import { Logger } from '@nestjs/common';
import {
    BitrixAuthServerClient,
    TokenOwnerResult,
} from '../clients/bitrix-auth-server.client';
import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
import { KnownPortal } from '../persistence/known-portal.repository';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceVendorNotifierService } from '../services/marketplace-vendor-notifier.service';
import { PortalRenameReporterService } from '../services/portal-rename-reporter.service';

const KNOWN: KnownPortal = {
    id: BigInt(2),
    domain: 'old.bitrix24.ru',
    memberId: 'member-1',
    install: null,
};
const REQUEST: PortalRequest = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    domain: 'new.bitrix24.ru',
    member_id: 'member-1',
};

const ownerOf = (host: string, memberId: string | null): TokenOwnerResult => ({
    ok: true,
    owner: { host, memberId, clientId: null },
});

function setup(answer: TokenOwnerResult) {
    const repository = { logEvent: jest.fn().mockResolvedValue(undefined) };
    const notifier = { notifyDaily: jest.fn().mockResolvedValue(undefined) };
    const service = new PortalRenameReporterService(
        {
            findTokenOwner: jest.fn().mockResolvedValue(answer),
        } as unknown as BitrixAuthServerClient,
        repository as unknown as MarketplaceInstallRepository,
        notifier as unknown as MarketplaceVendorNotifierService,
    );
    return { service, repository, notifier };
}

describe('PortalRenameReporterService (портал сменил адрес)', () => {
    it('Битрикс подтвердил новый адрес — запись в журнал и сообщение раз в сутки', async () => {
        const { service, repository, notifier } = setup(
            ownerOf('new.bitrix24.ru', 'member-1'),
        );

        await service.report(KNOWN, REQUEST);

        expect(repository.logEvent).toHaveBeenCalledWith({
            memberId: 'member-1',
            domain: 'old.bitrix24.ru',
            event: 'PORTAL_RENAMED',
            status: 'error',
            errorDetail:
                'Портал old.bitrix24.ru переименован: теперь он new.bitrix24.ru',
        });
        expect(notifier.notifyDaily).toHaveBeenCalledWith(
            'portal-renamed:2',
            expect.stringContaining('сменить адрес'),
        );
    });

    it.each<[string, TokenOwnerResult]>([
        ['токен другого портала', ownerOf('new.bitrix24.ru', 'member-9')],
        ['Битрикс назвал другой адрес', ownerOf('old.bitrix24.ru', 'member-1')],
        ['номер портала не назван', ownerOf('new.bitrix24.ru', null)],
        ['токен отвергнут', { ok: false, unavailable: false }],
        ['сервер не ответил', { ok: false, unavailable: true }],
    ])('%s — молчим', async (_, answer) => {
        const { service, repository, notifier } = setup(answer);

        await service.report(KNOWN, REQUEST);

        expect(repository.logEvent).not.toHaveBeenCalled();
        expect(notifier.notifyDaily).not.toHaveBeenCalled();
    });

    it('в фоне: сбой уходит в лог, а не человеку', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        const { service, notifier } = setup(
            ownerOf('new.bitrix24.ru', 'member-1'),
        );
        notifier.notifyDaily.mockRejectedValue(new Error('нет связи'));

        service.reportInBackground(KNOWN, REQUEST);
        await new Promise(resolve => setImmediate(resolve));

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('нет связи'));
        warn.mockRestore();
    });
});
