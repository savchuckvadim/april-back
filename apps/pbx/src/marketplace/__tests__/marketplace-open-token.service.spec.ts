import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceLocalAppService } from '../services/marketplace-local-app.service';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';

const OPEN: PortalRequest = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    refresh_token: 'rt',
    expires_in: 3600,
    domain: 'portal.bitrix24.ru',
    member_id: 'member-1',
};

const PORTAL = { id: BigInt(1) };
const USUAL = { isFirstConnection: false };
const FIRST = { isFirstConnection: true };

function setup({ created = false }: { created?: boolean } = {}) {
    const repository = {
        upsertPortal: jest.fn().mockResolvedValue({ portal: PORTAL, created }),
        upsertInstall: jest.fn().mockResolvedValue({ id: 'install-uuid' }),
    };
    const localApp = {
        onPortalInstalled: jest.fn().mockResolvedValue(undefined),
    };
    const service = new MarketplaceOpenTokenService(
        repository as unknown as MarketplaceInstallRepository,
        localApp as unknown as MarketplaceLocalAppService,
    );
    return { service, repository, localApp };
}

describe('MarketplaceOpenTokenService (токен из открытия приложения)', () => {
    it('токен сохранён, дату установки не трогаем', async () => {
        const { service, repository } = setup();

        const result = await service.store(OPEN, USUAL);

        expect(result).toMatchObject({
            status: 'success',
            appId: 'install-uuid',
        });
        expect(repository.upsertInstall).toHaveBeenCalledWith(
            expect.objectContaining({
                portalId: BigInt(1),
                domain: 'portal.bitrix24.ru',
                installation: false,
            }),
        );
    });

    it('обычное открытие: режим авторизации портала не трогаем', async () => {
        const { service, localApp } = setup();
        await service.store(OPEN, USUAL);
        expect(localApp.onPortalInstalled).not.toHaveBeenCalled();
    });

    it.each([
        ['новый портал', true],
        ['действующий портал', false],
    ])(
        'подключение без мастера установки, %s: правила те же, что при установке',
        async (_, created) => {
            const { service, localApp } = setup({ created });

            await service.store(OPEN, FIRST);

            expect(localApp.onPortalInstalled).toHaveBeenCalledWith({
                portal: PORTAL,
                created,
                domain: 'portal.bitrix24.ru',
                memberId: 'member-1',
            });
        },
    );

    it('нет токена обновления в запросе — отказ, в базу не пишем', async () => {
        const { service, repository } = setup();

        const result = await service.store(
            { ...OPEN, refresh_token: undefined },
            FIRST,
        );

        expect(result).toMatchObject({
            status: 'fail',
            message: 'Не хватает токенов в запросе открытия',
        });
        expect(repository.upsertPortal).not.toHaveBeenCalled();
    });

    it('сбой базы — отказ с причиной, а не исключение', async () => {
        const { service, repository, localApp } = setup();
        repository.upsertInstall.mockRejectedValue(new Error('db down'));

        await expect(service.store(OPEN, FIRST)).resolves.toMatchObject({
            status: 'fail',
            message: 'db down',
        });
        expect(localApp.onPortalInstalled).not.toHaveBeenCalled();
    });
});
