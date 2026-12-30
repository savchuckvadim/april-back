import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import {
    findDefaultWidget,
    MarketplaceComponentStateRepository,
    MarketplaceComponentType,
    WidgetCatalogItem,
} from '@lib/marketplace-core';
import {
    BitrixInstallRequestSource,
    BitrixOpenPayload,
    parseOpenParams,
} from '../lib/parse-install-params.util';
import {
    renderOutdatedWidgetPage,
    renderWidgetStubPage,
} from '../lib/widget-stub-page.util';
import { MarketplaceOpenTokenService } from './marketplace-open-token.service';
import { MarketplaceRequestVerifierService } from './marketplace-request-verifier.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from './marketplace-session.service';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceRouteResultDto } from '../dto/marketplace-router.dto';

/** Состояние для кабинета, когда запрос не прошёл проверку. */
const UNAUTHORIZED_STATE = 'unauthorized';

interface AppOpenOutcome {
    status: MarketplaceRouteResultDto['status'];
    state: PortalSessionState | typeof UNAUTHORIZED_STATE;
    /** Одноразовый код сессии */
    code?: string;
    /** Почему сессии нет */
    reason?: string;
}

/**
 * Маршрутизация открытий приложения «April».
 *
 * Битрикс открывает основное приложение POST-ом (в теле — AUTH_ID/
 * REFRESH_ID/member_id/DOMAIN): сервис проверяет запрос, сохраняет токены
 * из открытия (бесплатный refresh) и переводит фрейм в кабинет.
 *
 * Виджеты сюда больше НЕ приходят: их обработчик — сам адрес фронта
 * (widgetHandlerUrl, @lib/marketplace-core). Маршрут placement/:code остался
 * для прежних привязок и показывает, что вкладку нужно обновить.
 */
@Injectable()
export class MarketplaceRouterService {
    private readonly logger = new Logger(MarketplaceRouterService.name);

    /** Фронт основного приложения (кабинет в левом меню Битрикса) */
    readonly appRedirectUrl: string;

    constructor(
        private readonly verifier: MarketplaceRequestVerifierService,
        private readonly openToken: MarketplaceOpenTokenService,
        private readonly sessionService: MarketplaceSessionService,
        private readonly configService: ConfigService,
        private readonly repository: MarketplaceInstallRepository,
        private readonly componentState: MarketplaceComponentStateRepository,
    ) {
        this.appRedirectUrl =
            this.configService.get<string>('MARKETPLACE_APP_REDIRECT_URL') ??
            'https://bitrix.april-app.ru/cabinet';
    }

    /**
     * Открытие основного приложения (левое меню Битрикса).
     *
     * Гейт + сессия (этап 1 онбординга): состояние допуска
     * (onboarding/pending/active/blocked) и ОДНОРАЗОВЫЙ код сессии уезжают
     * на фронт в query; сырые member_id/т.п. фронту больше не передаются —
     * контекст он получает обменом кода (POST /session/exchange).
     * Непройденная проверка → redirect state=unauthorized (без кода).
     */
    async handleAppOpen(
        body: BitrixInstallRequestSource,
        query: BitrixInstallRequestSource,
    ): Promise<MarketplaceRouteResultDto> {
        const payload = parseOpenParams(body, query);
        const { status, state, code, reason } = await this.openApp(payload);
        return {
            status,
            redirectUrl: this.buildRedirectUrl(
                this.appRedirectUrl,
                payload,
                { status, state, code, reason },
                { omitMemberId: true },
            ),
            domain: payload.domain,
            memberId: payload.member_id,
            placement: payload.placement,
            state,
        };
    }

    /** Сначала проверка, потом запись токенов и сессия. */
    private async openApp(payload: BitrixOpenPayload): Promise<AppOpenOutcome> {
        const verdict = await this.verifier.verify(payload);
        if (!verdict.ok) {
            return {
                status: 'fail',
                state: UNAUTHORIZED_STATE,
                reason: verdict.reason,
            };
        }
        const { request, profile } = verdict;
        const stored = await this.openToken.store(request);
        const session = await this.sessionService.openSession(request, profile);
        return session.ok
            ? {
                  status: stored.status,
                  state: session.state,
                  code: session.code,
              }
            : {
                  status: 'fail',
                  state: UNAUTHORIZED_STATE,
                  reason: session.reason,
              };
    }

    /**
     * Открытие виджета по ПРЕЖНЕЙ привязке — через этот роутер.
     *
     * На фронт не переводим: после перехода на другой домен Битрикс фрейму
     * не отвечает, и виджет навсегда остаётся на заставке. Отдаём страницу
     * «вкладку нужно обновить», а если портал отключён, приложение удалено
     * или подключение не закончено — её причину.
     *
     * Токены из такого открытия НЕ сохраняем: прежние вкладки могут
     * принадлежать другому приложению портала (черновику из Маркета рядом с
     * локальным), и его токен затёр бы токен нынешнего.
     *
     * Неизвестный код — рассинхрон привязок с каталогом: warning в лог +
     * redirect в кабинет с reason=unknown_placement.
     */
    async handlePlacementOpen(
        code: string,
        body: BitrixInstallRequestSource,
        query: BitrixInstallRequestSource,
    ): Promise<MarketplaceRouteResultDto> {
        const payload = parseOpenParams(body, query);
        const widget = findDefaultWidget(code);

        if (!widget) {
            this.logger.warn(
                `Unknown placement code="${code}" domain=${payload.domain ?? '-'} member_id=${payload.member_id ?? '-'} — код отсутствует в манифесте`,
            );
            return {
                status: 'fail',
                redirectUrl: this.buildRedirectUrl(
                    this.appRedirectUrl,
                    payload,
                    { status: 'fail', reason: 'unknown_placement' },
                ),
                domain: payload.domain,
                memberId: payload.member_id,
                placement: payload.placement ?? code,
            };
        }
        this.logger.warn(
            `Прежняя привязка виджета "${code}": domain=${payload.domain ?? '-'} — нужно «Обновить виджеты» или удалить старое приложение`,
        );
        return {
            status: 'fail',
            redirectUrl: '',
            stubHtml:
                (await this.buildReadinessStub(widget, payload)) ??
                renderOutdatedWidgetPage(),
            domain: payload.domain,
            memberId: payload.member_id,
            placement: payload.placement ?? code,
        };
    }

    /**
     * HTML-заглушка с причиной, если портал отключён, приложение удалено или
     * подключение не закончено; undefined — причин нет.
     *
     * Готовность = агрегатный компонент pbx_entities продукта виджета
     * (component_code='' — его ведёт install-пайплайн и воркер provisioning)
     * в статусе installed. ЛЕГАСИ-порталы (approval_status IS NULL или
     * source!='marketplace') гейт пропускает: их сущности ставились вручную
     * в старом мире, marketplace-компонентов у них нет.
     */
    private async buildReadinessStub(
        widget: WidgetCatalogItem,
        payload: BitrixOpenPayload,
    ): Promise<string | undefined> {
        const appCode = BITRIX_APP_CODES.GARANT as string;
        const install = payload.member_id
            ? await this.repository.findInstallByMemberId(
                  payload.member_id,
                  appCode,
              )
            : payload.domain
              ? await this.repository.findInstallByDomain(
                    payload.domain,
                    appCode,
                )
              : null;

        // Нет marketplace-установки — легаси-мир (виджет привязан старым
        // способом): гейт не вмешивается.
        if (!install) {
            return undefined;
        }
        const portal = install.portals;
        if (
            portal.source !== 'marketplace' ||
            portal.approval_status === null
        ) {
            return undefined; // легаси-доверие (как в session-state)
        }

        // ФОРМУЛИРОВКИ заглушек: приложение подаётся в Маркет как
        // клиентский интерфейс ВНЕШНЕГО СЕРВИСА April. Тексты описывают
        // отсутствие подключения к внешней инфраструктуре, а НЕ
        // «выключенный функционал» (правило Маркета: функционал не должен
        // включаться/выключаться по дополнительным условиям или оплате).
        if (portal.approval_status === 'blocked') {
            return renderWidgetStubPage({
                title: 'Портал отключён от сервиса',
                message:
                    'Обмен данными между этим порталом и внешним сервисом April приостановлен. Чтобы возобновить подключение, напишите на april-app@mail.ru.',
            });
        }
        if (install.uninstalled_at) {
            return renderWidgetStubPage({
                title: 'Приложение удалено',
                message:
                    'Приложение April удалено с портала. Чтобы вернуть его, напишите в поддержку April или переустановите приложение.',
            });
        }

        const components = await this.componentState.findComponents({
            installId: install.id,
            productCode: widget.product,
            componentType: MarketplaceComponentType.PBX_ENTITIES,
        });
        const aggregate = components.find(item => item.component_code === '');
        if (aggregate?.status === 'installed') {
            return undefined; // сущности установлены — виджет готов
        }

        const awaitingApproval =
            !aggregate || aggregate.reason_code === 'awaiting_approval';
        return renderWidgetStubPage({
            title: 'Портал не подключён к сервису April',
            message: awaitingApproval
                ? 'Приложение April — клиентский интерфейс внешнего сервиса April. Обмен данными начнётся после подключения портала к серверной инфраструктуре April в рамках договора на настройку и сопровождение. Заявку можно оставить в кабинете приложения или написать на april-app@mail.ru.'
                : 'Идёт подключение портала к внешнему сервису April: на портале создаются необходимые поля, смарт-процессы и справочники. Обычно это занимает несколько минут.',
            showRetry: true,
        });
    }

    /**
     * Хук, вызываемый из универсальных списков (и прочих механик Битрикса,
     * дергающих URL). Заглушка-приёмник: журналирует и отвечает 200 —
     * обработчики по кодам добавляются по мере появления сценариев.
     */
    handleListHook(
        code: string,
        body: BitrixInstallRequestSource,
        query: BitrixInstallRequestSource,
    ): { status: 'ok'; code: string } {
        const payload = parseOpenParams(body, query);
        this.logger.log(
            `List hook received: code=${code} domain=${payload.domain ?? '-'} member_id=${payload.member_id ?? '-'}`,
        );
        return { status: 'ok', code };
    }

    private buildRedirectUrl(
        target: string,
        payload: BitrixOpenPayload,
        extra: Record<string, string | undefined>,
        options: { omitMemberId?: boolean } = {},
    ): string {
        const url = new URL(target);
        if (payload.domain) {
            url.searchParams.set('domain', payload.domain);
        }
        // Кабинет контекст получает обменом кода сессии — сырой member_id
        // в его query не передаём; виджетам (легаси-фронты) оставляем.
        if (payload.member_id && !options.omitMemberId) {
            url.searchParams.set('member_id', payload.member_id);
        }
        if (payload.lang) {
            url.searchParams.set('lang', payload.lang);
        }
        for (const [key, value] of Object.entries(extra)) {
            if (value) {
                url.searchParams.set(key, value);
            }
        }
        return url.toString();
    }
}
