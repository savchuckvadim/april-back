import { PrismaService } from '@/core/prisma';
import { ClientAccount } from '../deletion.types';
import { PLACEHOLDER_PORTAL_TABLE_RULES } from '../lib/linked-tables.registry';
import { ClientAccountsRepository } from '../repositories/client-accounts.repository';
import { LinkedRowsRepository } from '../repositories/linked-rows.repository';
import { LinkedRowsService } from '../services/linked-rows.service';

/** База отвечает по очереди: сначала состав таблиц, потом числа. */
function setup(
    answers: { columns: unknown[][]; counts: unknown[][] },
    accounts: ClientAccount[] = [],
) {
    const prisma = {
        $queryRaw: jest.fn(),
        $queryRawUnsafe: jest.fn(),
    };
    answers.columns.forEach(rows =>
        prisma.$queryRaw.mockResolvedValueOnce(rows),
    );
    answers.counts.forEach(rows =>
        prisma.$queryRawUnsafe.mockResolvedValueOnce(rows),
    );
    const service = new LinkedRowsService(
        new LinkedRowsRepository(prisma as unknown as PrismaService),
        {
            listByClient: jest.fn().mockResolvedValue(accounts),
        } as unknown as ClientAccountsRepository,
    );
    return { service, prisma };
}

const column = (tableName: string, columnName: string) => ({
    tableName,
    columnName,
});

describe('LinkedRowsService', () => {
    it('портал: считает и таблицы без внешнего ключа, числа базы — bigint', async () => {
        const { service, prisma } = setup({
            columns: [
                [column('portal_users', 'portal_id')],
                [
                    column('portal_users', 'portal_id'),
                    column('transcriptions', 'domain'),
                ],
            ],
            counts: [
                [
                    { tableName: 'portal_users', counted: 0n },
                    { tableName: 'transcriptions', counted: 2n },
                ],
            ],
        });

        const { blockers, removable } = await service.ofPortal(
            7,
            'garant.bitrix24.ru',
        );

        expect(blockers).toEqual([
            { title: 'Расшифровки звонков', count: 2, more: false, hint: null },
        ]);
        expect(removable).toEqual([]);
        expect(prisma.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    });

    it('больше тысячи строк — «больше», а не точное число', async () => {
        const { service } = setup({
            columns: [[column('deals', 'portalId')], []],
            counts: [[{ tableName: 'deals', counted: 1001n }]],
        });

        const { blockers } = await service.ofPortal(5, null);

        expect(blockers[0]).toMatchObject({ count: 1000, more: true });
    });

    it('таблиц много — запросы идут порциями по очереди', async () => {
        const many = Array.from({ length: 60 }, (_, index) =>
            column(`t${index}`, 'portal_id'),
        );
        const { service, prisma } = setup({
            columns: [many, []],
            counts: [[], [], [{ tableName: 't59', counted: 1n }]],
        });

        const { blockers } = await service.ofPortal(7, null);

        expect(prisma.$queryRawUnsafe).toHaveBeenCalledTimes(3);
        expect(blockers[0].title).toBe('Таблица «t59»');
    });

    it('заготовка: поставщик исчезнет вместе с ней, счета мешают', async () => {
        const { service } = setup({
            columns: [
                [column('invoice_templates', 'portal_id')],
                [column('agents', 'portalId')],
            ],
            counts: [
                [
                    { tableName: 'agents', counted: 1n },
                    { tableName: 'invoice_templates', counted: 2n },
                ],
            ],
        });

        const { blockers, removable } = await service.ofPortal(
            6,
            'etalon',
            PLACEHOLDER_PORTAL_TABLE_RULES,
        );

        expect(removable.map(item => item.title)).toEqual(['Поставщики']);
        expect(blockers.map(item => item.title)).toEqual(['Шаблоны счетов']);
    });

    it('клиент: порталы мешают, коды исчезнут', async () => {
        const { service, prisma } = setup({
            columns: [
                [
                    column('portals', 'client_id'),
                    column('portal_invites', 'client_id'),
                ],
            ],
            counts: [
                [
                    { tableName: 'portals', counted: 1n },
                    { tableName: 'portal_invites', counted: 4n },
                ],
            ],
        });

        const { blockers, removable } = await service.ofClient(5);

        expect(blockers.map(item => item.title)).toEqual(['Порталы']);
        expect(removable.map(item => item.title)).toEqual(['Коды подключения']);
        // Названия колонок «домен» и «портал» к клиенту не относятся.
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('клиент: учётки — поимённо, а не числом строк таблицы', async () => {
        const account = (id: bigint, inUse: boolean): ClientAccount => ({
            id,
            name: 'Пётр',
            surname: 'Иванов',
            email: `u${id}@company.ru`,
            inUse,
        });
        const { service, prisma } = setup(
            { columns: [[column('users', 'client_id')]], counts: [] },
            [account(1n, true), account(2n, false)],
        );

        const { blockers, removable } = await service.ofClient(5);

        expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
        expect(blockers).toHaveLength(1);
        expect(blockers[0]).toMatchObject({ title: 'Учётки людей', count: 1 });
        expect(blockers[0].hint).toContain('u1@company.ru');
        expect(removable).toEqual([
            {
                title: 'Учётки без доступа к порталам',
                count: 1,
                more: false,
                hint: 'Иванов Пётр, u2@company.ru',
            },
        ]);
    });
});
