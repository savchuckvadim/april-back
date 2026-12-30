import { Injectable, Logger } from '@nestjs/common';
import { BitrixAuthServerClient } from '../clients/bitrix-auth-server.client';
import { PortalRequest } from '../lib/parse-install-params.util';
import { KnownPortal } from '../persistence/known-portal.repository';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceVendorNotifierService } from './marketplace-vendor-notifier.service';

/**
 * Портал открыли с нового адреса. Сами адрес не меняем — его подтверждает
 * админ в карточке портала; наше дело — сказать ему об этом.
 *
 * Сообщаем, только если переименование подтвердил сервер авторизации
 * Битрикса: тот же номер портала (member_id) по новому адресу.
 */
@Injectable()
export class PortalRenameReporterService {
    private readonly logger = new Logger(PortalRenameReporterService.name);

    constructor(
        private readonly authServer: BitrixAuthServerClient,
        private readonly repository: MarketplaceInstallRepository,
        private readonly notifier: MarketplaceVendorNotifierService,
    ) {}

    /** Человек не ждёт: сервер авторизации может отвечать до 15 секунд. */
    reportInBackground(known: KnownPortal, request: PortalRequest): void {
        this.report(known, request).catch((error: unknown) =>
            this.logger.warn(
                `Переименование портала ${known.domain ?? '-'} не проверено: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            ),
        );
    }

    async report(known: KnownPortal, request: PortalRequest): Promise<void> {
        const result = await this.authServer.findTokenOwner(
            request.access_token,
        );
        const renamed =
            result.ok &&
            result.owner.host === request.domain &&
            result.owner.memberId !== null &&
            result.owner.memberId === known.memberId;
        if (!renamed) return;

        const detail = `Портал ${known.domain ?? '-'} переименован: теперь он ${request.domain}`;
        await this.repository.logEvent({
            memberId: request.member_id,
            domain: known.domain ?? undefined,
            event: 'PORTAL_RENAMED',
            status: 'error',
            errorDetail: detail,
        });
        await this.notifier.notifyDaily(
            `portal-renamed:${known.id}`,
            [
                `🏷 ${detail}.`,
                'Приложение April там не откроется, пока в карточке портала в админке не сменить адрес.',
            ].join('\n'),
        );
    }
}
