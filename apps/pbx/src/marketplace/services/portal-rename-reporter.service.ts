import { Injectable } from '@nestjs/common';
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
    constructor(
        private readonly authServer: BitrixAuthServerClient,
        private readonly repository: MarketplaceInstallRepository,
        private readonly notifier: MarketplaceVendorNotifierService,
    ) {}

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
