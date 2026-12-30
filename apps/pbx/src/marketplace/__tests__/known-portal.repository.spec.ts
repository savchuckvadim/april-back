import { PrismaService } from '@/core';
import { KnownPortalRepository } from '../persistence/known-portal.repository';

const QUERY = {
    memberId: 'member-1',
    host: 'portal.bitrix24.ru',
    appCode: 'garant_manager',
};
const INSTALL = { id: 'install-uuid', application_token: 'enc:app-token' };

const portalRow = (over: Record<string, unknown> = {}) => ({
    id: BigInt(2),
    domain: 'portal.bitrix24.ru',
    member_id: 'member-1',
    marketplace_installs: [INSTALL],
    ...over,
});

function setup(...rows: unknown[]) {
    const findFirst = jest.fn();
    rows.forEach(row => findFirst.mockResolvedValueOnce(row));
    const repository = new KnownPortalRepository({
        portal: { findFirst },
    } as unknown as PrismaService);
    return { repository, findFirst };
}

describe('KnownPortalRepository (что известно о портале до проверки)', () => {
    it('сначала ищет по member_id — по адресу уже не идёт', async () => {
        const { repository, findFirst } = setup(portalRow());

        await expect(repository.find(QUERY)).resolves.toEqual({
            id: BigInt(2),
            domain: 'portal.bitrix24.ru',
            memberId: 'member-1',
            install: INSTALL,
        });
        expect(findFirst).toHaveBeenCalledTimes(1);
        expect(findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { member_id: 'member-1' } }),
        );
    });

    it('по member_id нет — ищет по адресу', async () => {
        const { repository, findFirst } = setup(
            null,
            portalRow({ member_id: null }),
        );

        await expect(repository.find(QUERY)).resolves.toMatchObject({
            memberId: null,
        });
        expect(findFirst).toHaveBeenLastCalledWith(
            expect.objectContaining({ where: { domain: QUERY.host } }),
        );
    });

    it('берёт установку только этого приложения и только действующую', async () => {
        const { repository, findFirst } = setup(
            portalRow({ marketplace_installs: [] }),
        );

        await expect(repository.find(QUERY)).resolves.toMatchObject({
            install: null,
        });
        expect(findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                include: {
                    marketplace_installs: {
                        where: {
                            app_code: 'garant_manager',
                            uninstalled_at: null,
                        },
                        take: 1,
                    },
                },
            }),
        );
    });

    it('портала у нас нет — null', async () => {
        const { repository } = setup(null, null);
        await expect(repository.find(QUERY)).resolves.toBeNull();
    });
});
