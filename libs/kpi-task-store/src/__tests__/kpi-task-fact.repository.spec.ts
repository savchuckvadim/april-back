import { KPI_TASK_FACT_SCAN_PAGE } from '../constants/kpi-task-store.const';
import { KpiTaskFactRepository } from '../repositories/kpi-task-fact.repository';
import type { KpiTaskFactRow } from '../types/kpi-task-fact.type';

const at = (iso: string): Date => new Date(iso);

const task = (taskId: number, patch: Partial<KpiTaskFactRow> = {}) => ({
    taskId,
    groupId: 89,
    responsibleId: 7,
    status: 2,
    createdAt: at('2026-12-01T06:00:00Z'),
    deadlineAt: at('2026-12-20T15:00:00Z'),
    closedAt: null,
    changedAt: at('2026-12-19T10:00:00Z'),
    ...patch,
});

/** Лежащая строка в форме select репозитория. */
const stored = (row: KpiTaskFactRow) => ({
    taskId: BigInt(row.taskId),
    groupId: row.groupId,
    responsibleId: row.responsibleId,
    status: row.status,
    taskCreatedAt: row.createdAt,
    deadlineAt: row.deadlineAt,
    closedAt: row.closedAt,
    changedAt: row.changedAt,
});

type StoredRow = ReturnType<typeof stored>;
type Where = { taskId?: { in?: bigint[]; gt?: bigint } };

const setup = (lying: StoredRow[] = []) => {
    const kpiTaskFact = {
        findMany: jest.fn((args: { where: Where; take?: number }) => {
            const ids = args.where.taskId?.in;
            const after = args.where.taskId?.gt;
            const rows = lying.filter(
                row =>
                    (!ids || ids.includes(row.taskId)) &&
                    (after === undefined || row.taskId > after),
            );
            return Promise.resolve(
                args.take === undefined ? rows : rows.slice(0, args.take),
            );
        }),
        createMany: jest.fn((args: { data: unknown[] }) =>
            Promise.resolve({ count: args.data.length }),
        ),
        update: jest.fn(() => Promise.resolve({})),
        deleteMany: jest.fn((args: { where: { taskId: { in: bigint[] } } }) =>
            Promise.resolve({ count: args.where.taskId.in.length }),
        ),
        groupBy: jest.fn(() =>
            Promise.resolve([
                { responsibleId: 7, _count: { _all: 3 } },
                { responsibleId: null, _count: { _all: 5 } },
                { responsibleId: 9, _count: { _all: 1 } },
            ]),
        ),
        count: jest.fn(() => Promise.resolve(4)),
    };
    const $transaction = jest.fn(
        (work: (tx: { kpiTaskFact: typeof kpiTaskFact }) => Promise<unknown>) =>
            work({ kpiTaskFact }),
    );
    return {
        repository: new KpiTaskFactRepository({
            kpiTaskFact,
            $transaction,
        } as never),
        kpiTaskFact,
        $transaction,
    };
};

const SYNCED = at('2026-12-23T07:00:00Z');

describe('KpiTaskFactRepository.upsertMany', () => {
    it('новые вставляются, изменившиеся обновляются, совпавшие не трогаются', async () => {
        const same = task(1);
        const changed = task(2, {
            status: 5,
            closedAt: at('2026-12-21T09:00:00Z'),
        });
        const { repository, kpiTaskFact } = setup([
            stored(same),
            stored(task(2)),
        ]);
        const result = await repository.upsertMany(
            1n,
            [same, changed, task(3)],
            SYNCED,
        );
        expect(result).toEqual({
            inserted: 1,
            updated: 1,
            unchanged: 1,
            duplicates: 0,
        });
        expect(kpiTaskFact.createMany).toHaveBeenCalledWith({
            data: [
                expect.objectContaining({
                    id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
                    portalId: 1n,
                    taskId: 3n,
                    taskCreatedAt: at('2026-12-01T06:00:00Z'),
                    syncedAt: SYNCED,
                }),
            ],
            skipDuplicates: true,
        });
        expect(kpiTaskFact.update).toHaveBeenCalledTimes(1);
        expect(kpiTaskFact.update).toHaveBeenCalledWith({
            where: { portalId_taskId: { portalId: 1n, taskId: 2n } },
            data: expect.objectContaining({
                status: 5,
                closedAt: at('2026-12-21T09:00:00Z'),
                syncedAt: SYNCED,
            }) as Record<string, unknown>,
        });
        // Запись никогда не удаляет.
        expect(kpiTaskFact.deleteMany).not.toHaveBeenCalled();
    });

    it('повтор задачи во входе — выигрывает последний, повтор посчитан', async () => {
        const { repository, kpiTaskFact } = setup();
        const result = await repository.upsertMany(
            1n,
            [task(5, { status: 2 }), task(5, { status: 3 })],
            SYNCED,
        );
        expect(result.duplicates).toBe(1);
        expect(result.inserted).toBe(1);
        expect(kpiTaskFact.createMany).toHaveBeenCalledWith(
            expect.objectContaining({
                data: [expect.objectContaining({ taskId: 5n, status: 3 })],
            }),
        );
    });

    it('миллисекунды во входе не делают строку «изменившейся» (DATETIME хранит секунды)', async () => {
        const row = task(1);
        const { repository, kpiTaskFact } = setup([stored(row)]);
        const result = await repository.upsertMany(1n, [
            { ...row, changedAt: at('2026-12-19T10:00:00.789Z') },
        ]);
        expect(result.unchanged).toBe(1);
        expect(kpiTaskFact.update).not.toHaveBeenCalled();
    });

    it('пачки по 1000 строк — каждая своей транзакцией', async () => {
        const { repository, $transaction, kpiTaskFact } = setup();
        const rows = Array.from({ length: 2_500 }, (_, index) =>
            task(index + 1),
        );
        const result = await repository.upsertMany(1n, rows, SYNCED);
        expect(result.inserted).toBe(2_500);
        expect($transaction).toHaveBeenCalledTimes(3);
        expect($transaction).toHaveBeenCalledWith(expect.any(Function), {
            timeout: 60_000,
            maxWait: 10_000,
        });
        const sizes = kpiTaskFact.createMany.mock.calls.map(
            ([args]) => args.data.length,
        );
        expect(sizes).toEqual([1_000, 1_000, 500]);
    });

    it('пустой вход — ни транзакций, ни записи', async () => {
        const { repository, $transaction } = setup();
        expect(await repository.upsertMany(1n, [])).toEqual({
            inserted: 0,
            updated: 0,
            unchanged: 0,
            duplicates: 0,
        });
        expect($transaction).not.toHaveBeenCalled();
    });
});

describe('KpiTaskFactRepository: удаление', () => {
    it('по списку id — без повторов, кусками по 1000', async () => {
        const { repository, kpiTaskFact } = setup();
        const ids = [
            ...Array.from({ length: 1_500 }, (_, index) => index + 1),
            1,
        ];
        expect(await repository.deleteByTaskIds(1n, ids)).toBe(1_500);
        expect(kpiTaskFact.deleteMany).toHaveBeenCalledTimes(2);
        expect(kpiTaskFact.deleteMany).toHaveBeenCalledWith({
            where: {
                portalId: 1n,
                taskId: {
                    in: expect.arrayContaining([1n, 1_000n]) as bigint[],
                },
            },
        });
    });

    it('пустой список — ничего не удаляется', async () => {
        const { repository, kpiTaskFact } = setup();
        expect(await repository.deleteByTaskIds(1n, [])).toBe(0);
        expect(kpiTaskFact.deleteMany).not.toHaveBeenCalled();
    });

    it('«кроме увиденных»: пропавшие из прохода и строки чужой группы удаляются', async () => {
        const { repository, kpiTaskFact } = setup([
            stored(task(1)),
            stored(task(2)),
            stored(task(3, { groupId: 12 })),
            stored(task(4, { groupId: null })),
        ]);
        const deleted = await repository.deleteExceptSeen(
            1n,
            new Set([1, 3, 4]),
            { groupId: 89 },
        );
        expect(deleted).toBe(3);
        expect(kpiTaskFact.deleteMany).toHaveBeenCalledWith({
            where: { portalId: 1n, taskId: { in: [2n, 3n, 4n] } },
        });
    });

    it('«кроме увиденных» с пустым проходом без явного флага — ошибка, ничего не удалено', async () => {
        const { repository, kpiTaskFact } = setup([stored(task(1))]);
        await expect(
            repository.deleteExceptSeen(1n, new Set(), { groupId: 89 }),
        ).rejects.toThrow('ни одной задачи');
        expect(kpiTaskFact.deleteMany).not.toHaveBeenCalled();
        expect(
            await repository.deleteExceptSeen(1n, new Set(), {
                groupId: 89,
                allowEmptySeen: true,
            }),
        ).toBe(1);
    });

    it('все строки увидены и группа своя — удалять нечего', async () => {
        const { repository, kpiTaskFact } = setup([
            stored(task(1)),
            stored(task(2)),
        ]);
        expect(
            await repository.deleteExceptSeen(1n, new Set([1, 2]), {
                groupId: 89,
            }),
        ).toBe(0);
        expect(kpiTaskFact.deleteMany).not.toHaveBeenCalled();
    });
});

describe('KpiTaskFactRepository: чтение', () => {
    it('открытые id — обходом страницами по возрастанию id', async () => {
        const lying = Array.from(
            { length: KPI_TASK_FACT_SCAN_PAGE + 2 },
            (_, index) => stored(task(index + 1)),
        );
        const { repository, kpiTaskFact } = setup(lying);
        const ids = await repository.listOpenTaskIds(1n);
        expect(ids).toHaveLength(KPI_TASK_FACT_SCAN_PAGE + 2);
        expect(kpiTaskFact.findMany).toHaveBeenCalledTimes(2);
        expect(kpiTaskFact.findMany).toHaveBeenNthCalledWith(1, {
            where: { status: { notIn: [4, 5] }, portalId: 1n },
            select: { taskId: true, groupId: true },
            orderBy: { taskId: 'asc' },
            take: KPI_TASK_FACT_SCAN_PAGE,
        });
        expect(kpiTaskFact.findMany).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                where: {
                    status: { notIn: [4, 5] },
                    portalId: 1n,
                    taskId: { gt: BigInt(KPI_TASK_FACT_SCAN_PAGE) },
                },
            }),
        );
    });

    it('выборка потребителя → строки с числовым id и датами как есть', async () => {
        const row = task(10, {
            status: 5,
            closedAt: at('2026-12-21T09:00:00Z'),
        });
        const { repository, kpiTaskFact } = setup([stored(row)]);
        const rows = await repository.findInRanges({
            portalId: 1n,
            groupId: 89,
            responsibleIds: [7],
            ranges: [{ deadlineFrom: at('2026-11-30T21:00:00Z') }],
        });
        expect(rows).toEqual([row]);
        expect(kpiTaskFact.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    portalId: 1n,
                    groupId: 89,
                    responsibleId: { in: [7] },
                    OR: [{ deadlineAt: { gte: at('2026-11-30T21:00:00Z') } }],
                },
                orderBy: { taskId: 'asc' },
            }),
        );
    });

    it('нет выборок или пустой список сотрудников — без запроса к базе', async () => {
        const { repository, kpiTaskFact } = setup();
        const base = { portalId: 1n, groupId: 89 };
        expect(await repository.findInRanges({ ...base, ranges: [] })).toEqual(
            [],
        );
        expect(
            await repository.findInRanges({
                ...base,
                responsibleIds: [],
                ranges: [{ openOnly: true }],
            }),
        ).toEqual([]);
        expect(
            await repository.countByResponsible({
                ...base,
                responsibleIds: [],
                ranges: [{ openOnly: true }],
            }),
        ).toEqual(new Map());
        expect(kpiTaskFact.findMany).not.toHaveBeenCalled();
        expect(kpiTaskFact.groupBy).not.toHaveBeenCalled();
    });

    it('число по ответственным: строки без ответственного не считаются', async () => {
        const { repository, kpiTaskFact } = setup();
        const now = at('2026-12-23T07:00:00Z');
        const counts = await repository.countByResponsible({
            portalId: 1n,
            groupId: 89,
            responsibleIds: [7, 9],
            ranges: [{ openOnly: true, deadlineTo: now }],
        });
        expect(counts).toEqual(
            new Map([
                [7, 3],
                [9, 1],
            ]),
        );
        expect(kpiTaskFact.groupBy).toHaveBeenCalledWith({
            by: ['responsibleId'],
            where: {
                portalId: 1n,
                groupId: 89,
                responsibleId: { in: [7, 9] },
                OR: [
                    {
                        deadlineAt: { lt: now },
                        AND: [{ status: { notIn: [4, 5] } }],
                    },
                ],
            },
            _count: { _all: true },
        });
    });

    it('числа для админки: строк, открытых, открытых со сроком раньше «сейчас»', async () => {
        const { repository, kpiTaskFact } = setup();
        const now = at('2026-12-23T07:00:00Z');
        expect(await repository.stats(1n, now)).toEqual({
            rows: 4,
            open: 4,
            overdueNow: 4,
        });
        expect(kpiTaskFact.count).toHaveBeenCalledWith({
            where: { portalId: 1n },
        });
        expect(kpiTaskFact.count).toHaveBeenCalledWith({
            where: {
                portalId: 1n,
                status: { notIn: [4, 5] },
                deadlineAt: { lt: now },
            },
        });
        expect(await repository.countRows(1n)).toBe(4);
    });
});
