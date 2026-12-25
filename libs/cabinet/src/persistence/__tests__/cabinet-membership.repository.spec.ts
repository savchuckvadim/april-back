import { PortalUser } from 'generated/prisma';
import { PrismaService } from '@lib/core/prisma/prisma.service';
import {
    CabinetMembershipRepository,
    roleOnRepeatedAdd,
} from '../cabinet-membership.repository';

const REVOKED = new Date('2026-12-01T09:00:00Z');

const existing = (patch: Partial<PortalUser> = {}): PortalUser =>
    ({
        id: 'm-1',
        portalId: 12n,
        userId: 17n,
        role: 'member',
        bitrixUserId: '7',
        revokedAt: null,
        ...patch,
    }) as PortalUser;

const INPUT = { portalId: 12n, userId: 17n, invitedBy: 'admin' };

describe('CabinetMembershipRepository: повторное заведение', () => {
    let stored: PortalUser | null;
    let update: jest.Mock;
    let create: jest.Mock;
    let repository: CabinetMembershipRepository;

    beforeEach(() => {
        stored = existing();
        update = jest.fn().mockResolvedValue(existing());
        create = jest.fn().mockResolvedValue(existing());
        repository = new CabinetMembershipRepository({
            portalUser: {
                findUnique: jest.fn(() => Promise.resolve(stored)),
                update,
                create,
            },
        } as unknown as PrismaService);
    });

    /** Что записали в строку. */
    const written = (mock: jest.Mock): Partial<PortalUser> => {
        const [[args]] = mock.mock.calls as [[{ data: Partial<PortalUser> }]];
        return args.data;
    };

    it('новый человек — участник', async () => {
        stored = null;
        await repository.upsert(INPUT);
        expect(written(create)).toMatchObject({
            role: 'member',
            bitrixUserId: null,
        });
        expect(update).not.toHaveBeenCalled();
    });

    it.each(['owner', 'director', 'dept_head', 'group_head'])(
        'роль «%s» повторное заведение не понижает',
        async role => {
            stored = existing({ role });
            await repository.upsert(INPUT);
            expect(written(update).role).toBe(role);
        },
    );

    it('заявка становится участником', async () => {
        stored = existing({ role: 'pending' });
        await repository.upsert(INPUT);
        expect(written(update).role).toBe('member');
    });

    it('снятый доступ возвращается с прежней ролью', async () => {
        stored = existing({ role: 'director', revokedAt: REVOKED });
        await repository.upsert(INPUT);
        expect(written(update)).toMatchObject({
            role: 'director',
            revokedAt: null,
        });
    });

    it('снятая заявка и бывший владелец возвращаются участниками', () => {
        for (const role of ['pending', 'owner']) {
            expect(roleOnRepeatedAdd({ role, revokedAt: REVOKED })).toBe(
                'member',
            );
        }
    });

    it('роль, переданная явно, записывается как есть', async () => {
        await repository.upsert({ ...INPUT, role: 'pending' });
        expect(written(update).role).toBe('pending');
    });

    it('связь с Битриксом: без ID прежняя остаётся, null — отвязывает', async () => {
        await repository.upsert(INPUT);
        expect(written(update)).not.toHaveProperty('bitrixUserId');

        update.mockClear();
        await repository.setBitrixUser('m-1', null);
        expect(written(update).bitrixUserId).toBeNull();
    });
});
