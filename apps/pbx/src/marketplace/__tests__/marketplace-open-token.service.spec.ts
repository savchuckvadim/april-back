import { MarketplaceAppSecretsResolver } from '@lib/marketplace-core';
import {
    BitrixOpenPayload,
    InstallChannel,
} from '../lib/parse-install-params.util';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';

const OPEN: BitrixOpenPayload = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    refresh_token: 'rt',
    expires_in: 3600,
    domain: 'portal.bitrix24.ru',
    member_id: 'member-1',
    app_status: 'L',
};

function setup({ hasLocalKeys = true } = {}) {
    const repository = {
        upsertPortal: jest
            .fn()
            .mockResolvedValue({ portal: { id: BigInt(1) }, created: false }),
        upsertInstall: jest.fn().mockResolvedValue({ id: 'install-uuid' }),
    };
    const secrets = {
        hasLocalKeys: jest.fn().mockResolvedValue(hasLocalKeys),
    };
    const service = new MarketplaceOpenTokenService(
        repository as unknown as MarketplaceInstallRepository,
        secrets as unknown as MarketplaceAppSecretsResolver,
    );
    return { service, repository, secrets };
}

describe('MarketplaceOpenTokenService (токен из открытия приложения)', () => {
    it('открыли локальное приложение — токен сохранён, дату установки не трогаем', async () => {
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

    /*
     * april-dev 28.12.2026: рядом с новым локальным приложением остался
     * черновик из Маркета с тем же обработчиком. Его открытие записывало
     * токен, который ключами локального приложения уже не обновить.
     */
    it('открыли приложение из Маркета, а у портала своё локальное — токен не берём', async () => {
        const { service, repository, secrets } = setup();

        const result = await service.store({ ...OPEN, app_status: 'S' });

        expect(result.status).toBe('fail');
        expect(secrets.hasLocalKeys).toHaveBeenCalledWith({
            memberId: 'member-1',
            domain: 'portal.bitrix24.ru',
        });
        expect(repository.upsertPortal).not.toHaveBeenCalled();
        expect(repository.upsertInstall).not.toHaveBeenCalled();
    });

    it('приложение из Маркета на портале без своих ключей — сохраняем', async () => {
        const { service, repository } = setup({ hasLocalKeys: false });

        const result = await service.store({ ...OPEN, app_status: 'F' });

        expect(result.status).toBe('success');
        expect(repository.upsertInstall).toHaveBeenCalledTimes(1);
    });

    it('вид приложения не прислали — сохраняем, ключи не проверяем', async () => {
        const { service, secrets } = setup();

        const result = await service.store({ ...OPEN, app_status: undefined });

        expect(result.status).toBe('success');
        expect(secrets.hasLocalKeys).not.toHaveBeenCalled();
    });

    it('нет токенов в запросе — отказ, в базу не пишем', async () => {
        const { service, repository } = setup();

        const result = await service.store({
            ...OPEN,
            access_token: undefined,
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
