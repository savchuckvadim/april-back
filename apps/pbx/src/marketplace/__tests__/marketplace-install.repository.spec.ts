import { PrismaService } from '@/core';
import { MarketplaceComponentStateRepository } from '@lib/marketplace-core';
import {
    MarketplaceInstallRepository,
    UpsertInstallInput,
} from '../persistence/marketplace-install.repository';

jest.mock('@/shared/lib/utils/crypt.util', () => ({
    encrypt: (value: string) => `enc:${value}`,
    decrypt: (value: string) => value.replace('enc:', ''),
}));

const BEFORE = new Date('2026-07-13T10:00:00Z');
const NOW = new Date('2026-12-28T19:30:00Z');

const INPUT: UpsertInstallInput = {
    portalId: BigInt(2),
    appCode: 'garant_manager',
    domain: 'portal.bitrix24.ru',
    tokens: { accessToken: 'at', refreshToken: 'rt', expiresAt: NOW },
    installation: false,
};

function setup(uninstalledAt: Date | null) {
    const update = jest.fn().mockResolvedValue({ id: 'install-uuid' });
    const prisma = {
        marketplace_installs: {
            findUnique: jest.fn().mockResolvedValue({
                id: 'install-uuid',
                domain: 'portal.bitrix24.ru',
                lang: 'ru',
                scope: 'crm',
                installed_at: BEFORE,
                uninstalled_at: uninstalledAt,
            }),
            update,
        },
    };
    const repository = new MarketplaceInstallRepository(
        prisma as unknown as PrismaService,
        {} as MarketplaceComponentStateRepository,
    );
    const written = (): Record<string, unknown> =>
        (update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;
    return { repository, written };
}

describe('MarketplaceInstallRepository.upsertInstall: дата установки', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(NOW);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('установили заново — дата новая', async () => {
        const { repository, written } = setup(null);
        await repository.upsertInstall({ ...INPUT, installation: true });
        expect(written().installed_at).toEqual(NOW);
    });

    it('обычное открытие дату не трогает', async () => {
        const { repository, written } = setup(null);
        await repository.upsertInstall(INPUT);
        expect(written()).not.toHaveProperty('installed_at');
    });

    it('открыли после удаления — запись снова действует, дата новая', async () => {
        const { repository, written } = setup(BEFORE);
        await repository.upsertInstall(INPUT);
        expect(written()).toMatchObject({
            installed_at: NOW,
            uninstalled_at: null,
        });
    });
});
