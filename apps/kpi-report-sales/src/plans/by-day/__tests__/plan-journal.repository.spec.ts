import { Logger } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
} from '../../constants/plan-indicators.const';
import {
    PLAN_STATE_SENTINEL_BX_USER_ID,
    PLAN_STATE_VERSION,
} from '../constants/plan-days.const';
import type { PlanJournalRecord } from '../domain/plan-journal.util';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import {
    PlanJournalRepository,
    PlanJournalRowGoneError,
} from '../services/plan-journal.repository';

const DOMAIN = 'alfacentr.bitrix24.ru';
const PORTAL_ID = 7n;
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const INT_MAX = 2_147_483_647;
const JOURNAL_WHERE = {
    portalId: 7,
    bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.journal,
};

const entry = (userId: number, value: number | null) => ({
    userId,
    code: CALLS,
    value,
    periodType: PLAN_PERIOD_TYPE.month,
});

const row = (id: bigint, other: string | null) => ({ id, other });

const draft30 = (): PlanNormDraft => ({
    userId: 25,
    code: CALLS,
    unit: 'month',
    value: 30,
    validFrom: '2026-12-01',
    createdBy: 447,
    createdAt: Date.parse('2026-12-10T09:00:00.000Z'),
});

interface MemoryState {
    rows: Set<bigint>;
    norms: unknown[];
}

/**
 * База в памяти с настоящей транзакцией: изменения колбэка видны только
 * после его успеха, исключение — откат.
 */
function memoryDb(rowIds: bigint[]) {
    const state: MemoryState = { rows: new Set(rowIds), norms: [] };
    const txOf = (staged: MemoryState) => ({
        report_settings: {
            deleteMany: jest.fn(
                ({ where }: { where: { id: { in: bigint[] } } }) => {
                    const hit = where.id.in.filter(id => staged.rows.has(id));
                    hit.forEach(id => staged.rows.delete(id));
                    return Promise.resolve({ count: hit.length });
                },
            ),
        },
        kpiPlanNorm: {
            createMany: jest.fn(({ data }: { data: unknown[] }) => {
                staged.norms.push(...data);
                return Promise.resolve({ count: data.length });
            }),
        },
    });
    const prisma = {
        $transaction: async <T>(
            work: (tx: ReturnType<typeof txOf>) => Promise<T>,
        ): Promise<T> => {
            const staged: MemoryState = {
                rows: new Set(state.rows),
                norms: [...state.norms],
            };
            const result = await work(txOf(staged));
            state.rows = staged.rows;
            state.norms = staged.norms;
            return result;
        },
    };
    return { state, prisma };
}

/**
 * Prisma: строки журнала и нормы; интерактивная транзакция — колбэк
 * получает тот же клиент (tx).
 */
function makeRepository(
    rows: { id: bigint; other: string | null }[] = [],
    deleted = rows.length,
) {
    const client = {
        report_settings: {
            create: jest.fn().mockResolvedValue({}),
            findFirst: jest
                .fn()
                .mockResolvedValue(rows.length ? { id: rows[0].id } : null),
            findMany: jest.fn().mockResolvedValue(rows),
            deleteMany: jest.fn().mockResolvedValue({ count: deleted }),
        },
        kpiPlanNorm: {
            createMany: jest.fn(({ data }: { data: unknown[] }) =>
                Promise.resolve({ count: data.length }),
            ),
        },
    };
    const prisma = {
        ...client,
        $transaction: jest.fn(
            (work: (tx: typeof client) => Promise<unknown>): Promise<unknown> =>
                work(client),
        ),
    };
    const repository = new PlanJournalRepository(prisma as never);
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    return { repository, prisma, warn };
}

describe('PlanJournalRepository — строки журнала старых сохранений', () => {
    afterEach(() => jest.restoreAllMocks());

    it('запись: каждое сохранение — своя строка-сентинел (bxUserId −3) одной вставкой, без чтения', async () => {
        const { repository, prisma } = makeRepository();
        const record: PlanJournalRecord = {
            savedAt: '2026-12-10T09:00:00.000Z',
            savedBy: 447,
            entries: [entry(25, 30)],
        };

        await repository.append(PORTAL_ID, DOMAIN, record);

        expect(prisma.report_settings.findFirst).not.toHaveBeenCalled();
        const [{ data }] = prisma.report_settings.create.mock.calls[0] as [
            { data: { bxUserId: number; portalId: number; other: string } },
        ];
        expect(data).toMatchObject({
            domain: DOMAIN,
            portalId: 7,
            bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.journal,
        });
        expect(JSON.parse(data.other)).toEqual({
            version: PLAN_STATE_VERSION,
            ...record,
        });
    });

    it('чтение: записи вне integer-поля и чужие коды отбрасываются с warn, остальные остаются; битая строка — без записи (удалится без применения), с warn', async () => {
        const good = {
            savedAt: '2026-12-10T09:00:00.000Z',
            savedBy: 447,
            entries: [
                entry(25, 30),
                entry(26, INT_MAX + 1),
                entry(INT_MAX + 1, 5),
                { ...entry(27, 5), code: 'nope' },
            ],
        };
        const { repository, prisma, warn } = makeRepository([
            row(1n, JSON.stringify({ version: 1, ...good })),
            row(2n, '{не json'),
            row(3n, JSON.stringify({ entries: [] })),
            row(4n, null),
        ]);

        const rows = await repository.list(PORTAL_ID);

        expect(prisma.report_settings.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: JOURNAL_WHERE,
                orderBy: { id: 'asc' },
            }),
        );
        expect(rows.map(item => item.id)).toEqual([1n, 2n, 3n, 4n]);
        expect(rows[0].record?.entries).toEqual([entry(25, 30)]);
        expect(rows.slice(1).map(item => item.record)).toEqual([
            null,
            null,
            null,
        ]);
        const texts = warn.mock.calls.map(call => String(call[0]));
        expect(
            texts.filter(text => text.includes('битых записей 3')),
        ).toHaveLength(1);
        expect(
            texts.filter(text => text.includes('удаляется без применения')),
        ).toHaveLength(3);
    });

    it('применение строки: удаление строки и её нормы — одной интерактивной транзакцией (сначала удаление); момент создания нормы — момент сохранения', async () => {
        const { repository, prisma } = makeRepository([row(1n, '{}')]);
        const savedAt = Date.parse('2026-12-10T09:00:00.000Z');
        const drafts: PlanNormDraft[] = [
            {
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 30,
                validFrom: '2026-12-01',
                createdBy: 447,
                createdAt: savedAt,
            },
        ];
        const now = new Date('2026-12-16T09:00:00.000Z');

        await expect(
            repository.apply(PORTAL_ID, drafts, [1n], now),
        ).resolves.toBe(1);

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.report_settings.deleteMany).toHaveBeenCalledWith({
            where: { ...JOURNAL_WHERE, id: { in: [1n] } },
        });
        expect(
            prisma.report_settings.deleteMany.mock.invocationCallOrder[0],
        ).toBeLessThan(
            prisma.kpiPlanNorm.createMany.mock.invocationCallOrder[0],
        );
        const [{ data }] = prisma.kpiPlanNorm.createMany.mock.calls[0] as [
            { data: { createdAt: Date; updatedAt: Date; portalId: bigint }[] },
        ];
        expect(data[0].createdAt).toEqual(new Date(savedAt));
        expect(data[0].updatedAt).toEqual(now);
        expect(data[0].portalId).toBe(PORTAL_ID);
    });

    it('строка без новых норм (повтор, битая) — только удаление', async () => {
        const { repository, prisma } = makeRepository([row(2n, '{}')]);

        await expect(
            repository.apply(PORTAL_ID, [], [2n], new Date()),
        ).resolves.toBe(0);

        expect(prisma.kpiPlanNorm.createMany).not.toHaveBeenCalled();
        expect(prisma.report_settings.deleteMany).toHaveBeenCalledWith({
            where: { ...JOURNAL_WHERE, id: { in: [2n] } },
        });
    });

    it('строку уже удалил другой процесс (удалено 0) — откат: PlanJournalRowGoneError, нормы не создаются', async () => {
        const { repository, prisma } = makeRepository([], 0);

        await expect(
            repository.apply(PORTAL_ID, [draft30()], [1n], new Date()),
        ).rejects.toBeInstanceOf(PlanJournalRowGoneError);
        expect(prisma.kpiPlanNorm.createMany).not.toHaveBeenCalled();
    });

    it('два процесса с истёкшим замком применяют одну строку — нормы создаются один раз (транзакция второго откатывается)', async () => {
        const db = memoryDb([1n]);
        const first = new PlanJournalRepository(db.prisma as never);
        const second = new PlanJournalRepository(db.prisma as never);

        await expect(
            first.apply(PORTAL_ID, [draft30()], [1n], new Date()),
        ).resolves.toBe(1);
        await expect(
            second.apply(PORTAL_ID, [draft30()], [1n], new Date()),
        ).rejects.toBeInstanceOf(PlanJournalRowGoneError);

        expect(db.state.norms).toHaveLength(1);
        expect([...db.state.rows]).toEqual([]);
    });

    it('есть ли ждущие строки и очистка (сброс отметки переноса) — только журнал этого портала', async () => {
        const { repository, prisma } = makeRepository([row(5n, '{}')]);

        await expect(repository.hasPending(PORTAL_ID)).resolves.toBe(true);
        await expect(repository.clear(PORTAL_ID)).resolves.toBe(1);

        expect(prisma.report_settings.findFirst).toHaveBeenCalledWith({
            where: JOURNAL_WHERE,
            select: { id: true },
        });
        expect(prisma.report_settings.deleteMany).toHaveBeenCalledWith({
            where: JOURNAL_WHERE,
        });
    });
});
