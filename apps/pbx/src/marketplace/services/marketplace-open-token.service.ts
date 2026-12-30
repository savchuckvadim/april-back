import { Injectable, Logger } from '@nestjs/common';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import { MarketplaceInstallResultDto } from '../dto/marketplace-install.dto';
import {
    failedInstallResult,
    toUpsertInstallInput,
} from '../lib/install-upsert.util';
import { isInstallable, PortalRequest } from '../lib/parse-install-params.util';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceLocalAppService } from './marketplace-local-app.service';

/**
 * Токен из ОТКРЫТИЯ приложения: каждый запуск фрейма несёт свежую пару
 * AUTH_ID/REFRESH_ID — бесплатное обновление без oauth-сервера. Статус и дату
 * установки открытие не меняет: только токены, язык и права.
 *
 * Локальное приложение без мастера установки подключается прямо открытием:
 * тогда действуют те же правила портала, что при установке.
 *
 * Сервис только пишет: запрос уже проверен (MarketplaceRequestVerifierService).
 */
@Injectable()
export class MarketplaceOpenTokenService {
    private readonly logger = new Logger(MarketplaceOpenTokenService.name);
    private readonly appCode = BITRIX_APP_CODES.GARANT as string;

    constructor(
        private readonly repository: MarketplaceInstallRepository,
        private readonly localApp: MarketplaceLocalAppService,
    ) {}

    async store(
        payload: PortalRequest,
        { isFirstConnection }: { isFirstConnection: boolean },
    ): Promise<MarketplaceInstallResultDto> {
        if (!isInstallable(payload)) {
            return failedInstallResult(
                payload,
                'Не хватает токенов в запросе открытия',
            );
        }
        try {
            const { portal, created } = await this.repository.upsertPortal({
                memberId: payload.member_id,
                domain: payload.domain,
            });
            const install = await this.repository.upsertInstall(
                toUpsertInstallInput(payload, {
                    portalId: portal.id,
                    appCode: this.appCode,
                    installation: false,
                }),
            );
            // Только при подключении: обычное открытие не вправе менять
            // режим авторизации работающего портала.
            if (isFirstConnection) {
                await this.localApp.onPortalInstalled({
                    portal,
                    created,
                    domain: payload.domain,
                    memberId: payload.member_id,
                });
            }
            return {
                ...failedInstallResult(payload),
                status: 'success',
                appId: install.id,
            };
        } catch (error) {
            this.logger.error(
                `Токен открытия не сохранён: domain=${payload.domain}`,
                error instanceof Error ? error.stack : String(error),
            );
            return failedInstallResult(
                payload,
                error instanceof Error ? error.message : String(error),
            );
        }
    }
}
