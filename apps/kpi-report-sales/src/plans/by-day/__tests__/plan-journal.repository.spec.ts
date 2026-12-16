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
import { PlanJournalRepository } from '../services/plan-journal.repository';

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

/** Prisma: строки журнала и нормы; транзакция — все операции вместе. */
function makeRepository(rows: { id: bigint; other: string | null }[] = []) {
    const prisma = {
        report_settings: {
            create: jest.fn().mockResolvedValue({}),
            findFirst: jest
                .fn()
                .mockResolvedValue(rows.length ? { id: rows[0].id } : null),
            findMany: jest.fn().mockResolvedValue(rows),
            deleteMany: jest.fn().mockResolvedValue({ count: rows.length }),
        },
        kpiPlanNorm: {
            createMany: jest.fn(({ data }: { data: unknown[] }) =>
                Promise.resolve({ count: data.length }),
            ),
        },
        $transaction: jest.fn((operations: Promise<unknown>[]) =>
            Promise.all(operations),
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

    it('применение строки: её нормы и удаление — одной транзакцией; момент создания нормы — момент сохранения', async () => {
        const { repository, prisma } = makeRepository();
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
        const [operations] = prisma.$transaction.mock.calls[0];
        expect(operations).toHaveLength(2);
        expect(prisma.report_settings.deleteMany).toHaveBeenCalledWith({
            where: { ...JOURNAL_WHERE, id: { in: [1n] } },
        });
        const [{ data }] = prisma.kpiPlanNorm.createMany.mock.calls[0] as [
            { data: { createdAt: Date; updatedAt: Date; portalId: bigint }[] },
        ];
        expect(data[0].createdAt).toEqual(new Date(savedAt));
        expect(data[0].updatedAt).toEqual(now);
        expect(data[0].portalId).toBe(PORTAL_ID);
    });

    it('строка без новых норм (повтор, битая) — только удаление, без транзакции', async () => {
        const { repository, prisma } = makeRepository();

        await expect(
            repository.apply(PORTAL_ID, [], [2n], new Date()),
        ).resolves.toBe(0);

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.kpiPlanNorm.createMany).not.toHaveBeenCalled();
        expect(prisma.report_settings.deleteMany).toHaveBeenCalledWith({
            where: { ...JOURNAL_WHERE, id: { in: [2n] } },
        });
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
