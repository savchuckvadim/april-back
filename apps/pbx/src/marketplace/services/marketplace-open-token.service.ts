import { Injectable, Logger } from '@nestjs/common';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import { MarketplaceAppSecretsResolver } from '@lib/marketplace-core';
import { MarketplaceInstallResultDto } from '../dto/marketplace-install.dto';
import {
    failedInstallResult,
    toUpsertInstallInput,
} from '../lib/install-upsert.util';
import {
    BITRIX_LOCAL_APP_STATUS,
    BitrixOpenPayload,
    isInstallable,
} from '../lib/parse-install-params.util';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';

/**
 * Токен из ОТКРЫТИЯ приложения: каждый запуск фрейма несёт свежую пару
 * AUTH_ID/REFRESH_ID — бесплатное обновление без oauth-сервера. Статус и дату
 * установки открытие не меняет: только токены, домен, язык и права.
 */
@Injectable()
export class MarketplaceOpenTokenService {
    private readonly logger = new Logger(MarketplaceOpenTokenService.name);
    private readonly appCode = BITRIX_APP_CODES.GARANT as string;

    constructor(
        private readonly repository: MarketplaceInstallRepository,
        private readonly appSecrets: MarketplaceAppSecretsResolver,
    ) {}

    async store(
        payload: BitrixOpenPayload,
    ): Promise<MarketplaceInstallResultDto> {
        if (!isInstallable(payload)) {
            return failedInstallResult(
                payload,
                'Не хватает токенов в запросе открытия',
            );
        }
        try {
            if (await this.isAnotherApp(payload)) {
                this.logger.warn(
                    `Открыто приложение из Маркета, а у портала своё локальное — токен не сохранён: domain=${payload.domain}`,
                );
                return failedInstallResult(
                    payload,
                    'Открыто другое приложение April — токен не сохранён',
                );
            }
            const { portal } = await this.repository.upsertPortal({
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
            return {
                ...failedInstallResult(payload),
                status: 'success',
                appId: install.id,
            };
        } catch (error) {
            this.logger.error(
                `Токен открытия не сохранён: domain=${payload.domain ?? '-'}`,
                error instanceof Error ? error.stack : String(error),
            );
            return failedInstallResult(
                payload,
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    /**
     * Открыли приложение из Маркета на портале, где внесены ключи СВОЕГО
     * локального приложения. Установка у портала одна, и чужой токен затёр бы
     * рабочий: ключами локального приложения его не обновить.
     */
    private async isAnotherApp(payload: BitrixOpenPayload): Promise<boolean> {
        if (
            !payload.app_status ||
            payload.app_status === BITRIX_LOCAL_APP_STATUS
        ) {
            return false;
        }
        return this.appSecrets.hasLocalKeys({
            memberId: payload.member_id,
            domain: payload.domain,
        });
    }
}
