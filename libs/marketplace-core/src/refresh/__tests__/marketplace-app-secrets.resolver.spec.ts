import { ConfigService } from '@nestjs/config';
import {
    localAppSecretCodeByDomain,
    localAppSecretCodeByMemberId,
    SHARED_APP_SECRET_CODE,
} from '../../domain/app-secret-code.util';
import { MarketplaceAuthRepository } from '../../persistence/marketplace-auth.repository';
import { MarketplaceAppSecretsResolver } from '../marketplace-app-secrets.resolver';

const KEYS = { clientId: 'local.1', clientSecret: 'secret' };
const PORTAL = { memberId: 'member-1', domain: 'portal.bitrix24.ru' };

function setup(rows: readonly string[]) {
    const findAppSecrets = jest.fn((code: string) =>
        Promise.resolve(rows.includes(code) ? KEYS : null),
    );
    const resolver = new MarketplaceAppSecretsResolver(
        { findAppSecrets } as unknown as MarketplaceAuthRepository,
        { get: () => 'true' } as unknown as ConfigService,
    );
    return { resolver, findAppSecrets };
}

describe('MarketplaceAppSecretsResolver.hasLocalKeys', () => {
    it.each([
        ['по member_id', localAppSecretCodeByMemberId(PORTAL.memberId)],
        ['по домену', localAppSecretCodeByDomain(PORTAL.domain)],
    ])('ключи портала внесены (%s) — да', async (_, code) => {
        const { resolver } = setup([code]);
        await expect(resolver.hasLocalKeys(PORTAL)).resolves.toBe(true);
    });

    it('общая пара Маркета своими ключами портала не считается', async () => {
        const { resolver } = setup([SHARED_APP_SECRET_CODE]);
        await expect(resolver.hasLocalKeys(PORTAL)).resolves.toBe(false);
    });

    it('портал неизвестен — нет, в базу не ходим', async () => {
        const { resolver, findAppSecrets } = setup([]);
        await expect(resolver.hasLocalKeys({})).resolves.toBe(false);
        expect(findAppSecrets).not.toHaveBeenCalled();
    });
});
