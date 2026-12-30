import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';

const OPEN: PortalRequest = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    refresh_token: 'rt',
    expires_in: 3600,
    domain: 'portal.bitrix24.ru',
    member_id: 'member-1',
};

function setup() {
    const repository = {
        upsertPortal: jest
            .fn()
            .mockResolvedValue({ portal: { id: BigInt(1) }, created: false }),
        upsertInstall: jest.fn().mockResolvedValue({ id: 'install-uuid' }),
    };
    const service = new MarketplaceOpenTokenService(
        repository as unknown as MarketplaceInstallRepository,
    );
    return { service, repository };
}

describe('MarketplaceOpenTokenService (токен из открытия приложения)', () => {
    it('токен сохранён, дату установки не трогаем', async () => {
        const { service, repository } = setup();

        const result = await service.store(OPEN);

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

    it('нет токена обновления в запросе — отказ, в базу не пишем', async () => {
        const { service, repository } = setup();

        const result = await service.store({
            ...OPEN,
            refresh_token: undefined,
        });

        expect(result).toMatchObject({
            status: 'fail',
            message: 'Не хватает токенов в запросе открытия',
        });
        expect(repository.upsertPortal).not.toHaveBeenCalled();
    });

    it('сбой базы — отказ с причиной, а не исключение', async () => {
        const { service, repository } = setup();
        repository.upsertInstall.mockRejectedValue(new Error('db down'));

        await expect(service.store(OPEN)).resolves.toMatchObject({
            status: 'fail',
            message: 'db down',
        });
    });
});
