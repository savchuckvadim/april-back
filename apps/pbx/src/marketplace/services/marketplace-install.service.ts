import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import {
    BitrixInstallRequestSource,
    BitrixInstallTokenPayload,
    isInstallable,
    parseInstallParams,
    PortalRequest,
} from '../lib/parse-install-params.util';
import {
    failedInstallResult,
    toUpsertInstallInput,
} from '../lib/install-upsert.util';
import { maskedJson } from '../lib/mask-payload.util';
import { REQUEST_REFUSAL_MESSAGES } from '../lib/request-refusal.const';
import { MarketplaceInstallResultDto } from '../dto/marketplace-install.dto';
import {
    InstallStatus,
    MarketplaceInstallRepository,
} from '../persistence/marketplace-install.repository';
import { MarketplaceEventSyncService } from './marketplace-event-sync.service';
import { MarketplaceLocalAppService } from './marketplace-local-app.service';
import { MarketplaceRequestVerifierService } from './marketplace-request-verifier.service';
import {
    COMPONENT_REASON_BITRIX_ARCHIVE,
    MarketplaceComponentType,
    SALES_SMART_SCENARIOS,
} from '../config/marketplace-manifest';

/**
 * Установка приложения «April» (локальное приложение Битрикс24; тот же
 * конвейер обслуживает и тиражную установку). Сначала запрос проверяет
 * MarketplaceRequestVerifierService — до этого портал и установку не
 * трогаем. Затем пайплайн:
 *
 *  [1] tokens_stored     — портал (member_id-first) + установка + токены;
 *                          правила локального приложения (режим авторизации
 *                          нового портала, перепривязка секрета к member_id)
 *  [2] events_bound      — event.bind: ONAPPUNINSTALL/ONAPPUPDATE/ONAPPPAYMENT
 *  [3] умные сценарии    — ставит сам Битрикс из архива карточки решения;
 *                          здесь только фиксация состава (skipped/bitrix_archive)
 *  [4] installed         — provisioning pbx-сущностей запускается при
 *                          активации продукта, здесь — компонент «ожидает»
 *
 * ВИДЖЕТЫ (placement.bind) ПРИ УСТАНОВКЕ НЕ СТАВЯТСЯ (решение владельца
 * 07.11.2026): на действующих порталах виджеты уже стоят старыми
 * привязками, и автоматическая установка дала бы дубли. Виджеты ставит
 * админ по списку `app_widgets` портала — MarketplaceAdminService. Прежние
 * отметки «виджет стоит» установка сбрасывает: Битрикс удаляет привязки
 * приложения вместе с ним.
 *
 * Хранение — ТОЛЬКО маркетплейс-таблицы (marketplace_installs и др.);
 * легаси bitrix_apps/bitrix_tokens не используются.
 * Любой шаг с ошибкой → install_status=error + error_step, но iframe-флоу
 * всё равно получает redirect (страница установки покажет ошибку).
 */
@Injectable()
export class MarketplaceInstallService {
    private readonly logger = new Logger(MarketplaceInstallService.name);

    /** Куда редиректить iframe мастера установки после сохранения */
    readonly installRedirectUrl: string;
    /** Публичный URL этого API (для HANDLER'ов event.bind/placement.bind) */
    readonly apiPublicUrl: string;

    readonly appCode = BITRIX_APP_CODES.GARANT as string;

    constructor(
        private readonly verifier: MarketplaceRequestVerifierService,
        private readonly repository: MarketplaceInstallRepository,
        private readonly eventSync: MarketplaceEventSyncService,
        private readonly localApp: MarketplaceLocalAppService,
        private readonly configService: ConfigService,
    ) {
        this.installRedirectUrl =
            this.configService.get<string>(
                'MARKETPLACE_INSTALL_REDIRECT_URL',
            ) ?? 'https://bitrix.april-app.ru/install';
        this.apiPublicUrl =
            this.configService.get<string>('MARKETPLACE_API_PUBLIC_URL') ??
            'https://api.pbx.april-app.ru';
    }

    /**
     * Установка напрямую от Битрикса (оба канала: ONAPPINSTALL callback
     * и iframe мастера установки PLACEMENT=DEFAULT). Идемпотентно.
     */
    async installFromBitrixRequest(
        body: BitrixInstallRequestSource,
        query: BitrixInstallRequestSource,
    ): Promise<MarketplaceInstallResultDto> {
        const payload = parseInstallParams(body, query);
        await this.repository.logEvent({
            memberId: payload.member_id,
            domain: payload.domain,
            event: `INSTALL_${payload.channel.toUpperCase()}`,
            status: 'received',
            payload: maskedJson({ body, query }),
        });
        if (!isInstallable(payload)) {
            return this.reject(
                payload,
                'Не хватает токенов в запросе установки',
            );
        }
        const verdict = await this.verifier.verify(payload);
        if (!verdict.ok) return this.reject(payload, verdict.message);
        // Открывать приложение вправе любой сотрудник, а ставить — нет:
        // установка сбрасывает виджеты и события портала.
        return verdict.profile.isAdmin
            ? this.runInstallPipeline(verdict.request)
            : this.reject(payload, REQUEST_REFUSAL_MESSAGES.admin_required);
    }

    /**
     * Установка не принята. Итог — и в журнал: иначе там остаётся только
     * «получено», и сорванная установка выглядит незаконченной.
     */
    private async reject(
        payload: BitrixInstallTokenPayload,
        message: string,
    ): Promise<MarketplaceInstallResultDto> {
        this.logger.warn(
            `Install rejected: channel=${payload.channel} domain=${payload.domain ?? '-'} — ${message}`,
        );
        await this.repository.logEvent({
            memberId: payload.member_id,
            domain: payload.domain,
            event: `INSTALL_${payload.channel.toUpperCase()}`,
            status: 'error',
            errorDetail: message,
        });
        return failedInstallResult(payload, message);
    }

    /** Пайплайн установки по проверенному запросу (см. док-комментарий класса) */
    private async runInstallPipeline(
        payload: PortalRequest,
    ): Promise<MarketplaceInstallResultDto> {
        const base = failedInstallResult(payload);
        const domain = payload.domain;
        const accessToken = payload.access_token;
        let step = 'tokens';
        let installId: string | undefined;

        try {
            // [1] Портал + установка + токены + правила локального приложения
            const { portal, created } = await this.repository.upsertPortal({
                memberId: payload.member_id,
                domain,
            });
            const install = await this.repository.upsertInstall(
                toUpsertInstallInput(payload, {
                    portalId: portal.id,
                    appCode: this.appCode,
                    installation: true,
                }),
            );
            installId = install.id;
            await this.repository.markPlacementsDropped(install.id);
            await this.localApp.onPortalInstalled({
                portal,
                created,
                domain,
                memberId: payload.member_id,
            });

            // [2] События жизненного цикла — diff-синхронизация с эталоном
            step = 'events';
            await this.eventSync.syncEvents(domain, accessToken);
            await this.repository.updateInstallStatus(
                install.id,
                InstallStatus.EVENTS_BOUND,
            );

            // Виджеты здесь НЕ ставятся — см. док-комментарий класса.

            // [3] Умные сценарии — ЗАГЛУШКА (фиксируем состав, не устанавливаем)
            step = 'smart_scenarios';
            await this.registerSmartScenarioStubs(install.id, portal.id);

            // [4] Provisioning pbx-сущностей запускается НЕ здесь, а при
            // активации продукта (approve заявки → MarketplaceProductService).
            // Здесь — агрегатный компонент «ожидает одобрения»; при
            // ПЕРЕустановке на портале с активным sales статус сущностей
            // не сбрасывается (они уже установлены/устанавливаются).
            step = 'finish';
            const products = await this.repository.findPortalProducts(
                portal.id,
            );
            const salesActive = products.some(
                product =>
                    product.product_code === 'sales' &&
                    product.status === 'active',
            );
            if (!salesActive) {
                await this.repository.upsertComponents(install.id, portal.id, [
                    {
                        productCode: 'sales',
                        componentType: MarketplaceComponentType.PBX_ENTITIES,
                        componentCode: '',
                        status: 'pending',
                        reasonCode: 'awaiting_approval',
                        errorDetail:
                            'Установка pbx-сущностей запустится после одобрения подключения вендором',
                    },
                ]);
            }
            await this.repository.updateInstallStatus(
                install.id,
                InstallStatus.INSTALLED,
            );

            await this.repository.logEvent({
                memberId: payload.member_id,
                domain,
                event: `INSTALL_${payload.channel.toUpperCase()}`,
                status: 'processed',
            });
            this.logger.log(
                `Install completed: domain=${domain} member_id=${payload.member_id} install=${install.id}`,
            );
            return { ...base, status: 'success', appId: install.id };
        } catch (error) {
            const detail =
                error instanceof Error ? error.message : String(error);
            this.logger.error(
                `Install failed at step=${step}: domain=${domain}`,
                error instanceof Error ? error.stack : String(error),
            );
            if (installId) {
                await this.repository.updateInstallStatus(
                    installId,
                    InstallStatus.ERROR,
                    step,
                    detail,
                );
            }
            await this.repository.logEvent({
                memberId: payload.member_id,
                domain,
                event: `INSTALL_${payload.channel.toUpperCase()}`,
                status: 'error',
                errorDetail: `step=${step}: ${detail}`,
            });
            return { ...base, message: detail };
        }
    }

    /**
     * Умные сценарии ставит сам Битрикс из архива, приложенного к карточке
     * решения (экспорт с портала вендора) — бэк их НЕ устанавливает.
     * Здесь только фиксация состава для экрана прогресса.
     */
    private async registerSmartScenarioStubs(
        installId: string,
        portalId: bigint,
    ): Promise<void> {
        await this.repository.upsertComponents(
            installId,
            portalId,
            SALES_SMART_SCENARIOS.map(scenario => ({
                productCode: scenario.product,
                componentType: MarketplaceComponentType.SMART_SCENARIO,
                componentCode: scenario.code,
                status: 'skipped' as const,
                reasonCode: COMPONENT_REASON_BITRIX_ARCHIVE,
                errorDetail: `Сценарий «${scenario.title}» устанавливается Битриксом из архива карточки решения`,
            })),
        );
    }
}
