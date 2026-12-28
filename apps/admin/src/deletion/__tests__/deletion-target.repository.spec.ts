import { PrismaService } from '@/core/prisma';
import { ClientAccountsRepository } from '../repositories/client-accounts.repository';
import { DeletionTargetRepository } from '../repositories/deletion-target.repository';

function setup() {
    const calls: string[] = [];
    const step = (name: string) =>
        jest.fn(() => {
            calls.push(name);
            return Promise.resolve({ count: 1 });
        });
    const tx = {
        agents: {
            findMany: jest.fn().mockResolvedValue([{ id: 40n }]),
            deleteMany: step('agents'),
        },
        rqs: { deleteMany: step('rqs') },
        portal: { delete: step('portal') },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 9n }]) },
        personal_access_tokens: { deleteMany: step('tokens') },
        client: { delete: step('client') },
    };
    const prisma = {
        $transaction: jest.fn((run: (client: typeof tx) => Promise<void>) =>
            run(tx),
        ),
    };
    const targets = new DeletionTargetRepository(
        prisma as unknown as PrismaService,
    );
    return { targets, tx, calls };
}

describe('DeletionTargetRepository', () => {
    it('заготовка: реквизиты и поставщики удаляются до портала', async () => {
        const { targets, tx, calls } = setup();

        await targets.deletePlaceholderPortal(6n);

        expect(calls).toEqual(['rqs', 'agents', 'portal']);
        expect(tx.agents.findMany).toHaveBeenCalledWith({
            where: { portalId: 6n },
            select: { id: true },
        });
        expect(tx.rqs.deleteMany).toHaveBeenCalledWith({
            where: { agentId: { in: [40n] } },
        });
        expect(tx.agents.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: [40n] } },
        });
    });

    it('клиент: сначала ссылки и входы его учёток, потом он сам', async () => {
        const { targets, tx, calls } = setup();

        await targets.deleteClient(5n);

        expect(calls).toEqual(['tokens', 'client']);
        expect(tx.personal_access_tokens.deleteMany).toHaveBeenCalledWith({
            where: { tokenable_type: 'User', tokenable_id: { in: [9n] } },
        });
    });
});

describe('ClientAccountsRepository', () => {
    const user = (id: bigint, portalUsers: unknown[], telegram: unknown[]) => ({
        id,
        name: 'Пётр',
        surname: 'Иванов',
        email: null,
        portalUsers,
        telegramBindings: telegram,
    });

    it('доступ к порталу или Telegram — учёткой пользуются', async () => {
        const findMany = jest
            .fn()
            .mockResolvedValue([
                user(1n, [{ id: 'm' }], []),
                user(2n, [], [{ id: 't' }]),
                user(3n, [], []),
            ]);
        const accounts = new ClientAccountsRepository({
            user: { findMany },
        } as unknown as PrismaService);

        const found = await accounts.listByClient(5);

        expect(found.map(account => account.inUse)).toEqual([
            true,
            true,
            false,
        ]);
        expect(found[0]).not.toHaveProperty('portalUsers');
    });
});
