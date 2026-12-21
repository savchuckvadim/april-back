import { Prisma } from 'generated/prisma';
import { KPI_DAY_VALUE_CODE } from '../constants/kpi-day-value.const';
import { KpiDayValueRepository } from '../repositories/kpi-day-value.repository';

const dbDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const CODE = KPI_DAY_VALUE_CODE.tasksOpenOverdueEod;

const setup = (rows: unknown[] = []) => {
    const kpiDayValue = {
        upsert: jest.fn((args: unknown) => args),
        findMany: jest.fn(() => Promise.resolve(rows)),
        findFirst: jest.fn(() => Promise.resolve(rows[0] ?? null)),
    };
    const prisma = {
        kpiDayValue,
        $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
    };
    return {
        repository: new KpiDayValueRepository(prisma as never),
        kpiDayValue,
        prisma,
    };
};

describe('KpiDayValueRepository', () => {
    it('upsert по (портал, день, сотрудник, код): нули тоже, даты руками, Decimal', async () => {
        const { repository, kpiDayValue, prisma } = setup();
        const now = new Date('2026-12-20T16:50:00Z');
        const written = await repository.upsertDay(
            7n,
            '2026-12-20',
            CODE,
            new Map([
                [11, 3],
                [12, 0],
            ]),
            now,
        );
        expect(written).toBe(2);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(kpiDayValue.upsert).toHaveBeenCalledTimes(2);
        const [first] = kpiDayValue.upsert.mock.calls[0] as [
            {
                where: unknown;
                create: Record<string, unknown>;
                update: Record<string, unknown>;
            },
        ];
        expect(first.where).toEqual({
            portalId_day_userId_code: {
                portalId: 7n,
                day: dbDay('2026-12-20'),
                userId: 11,
                code: CODE,
            },
        });
        expect(first.create).toEqual(
            expect.objectContaining({
                createdAt: now,
                updatedAt: now,
                portalId: 7n,
                userId: 11,
                code: CODE,
            }),
        );
        expect(String(first.create.id)).toHaveLength(36);
        expect((first.create.value as Prisma.Decimal).toNumber()).toBe(3);
        expect(first.update).toEqual(
            expect.objectContaining({ updatedAt: now }),
        );
        const [second] = kpiDayValue.upsert.mock.calls[1] as [
            { create: { value: Prisma.Decimal } },
        ];
        expect(second.create.value.toNumber()).toBe(0);
    });

    it('пусто — ни одного запроса', async () => {
        const { repository, prisma, kpiDayValue } = setup();
        expect(
            await repository.upsertDay(7n, '2026-12-20', CODE, new Map()),
        ).toBe(0);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(
            await repository.findRange(
                7n,
                '2026-12-18',
                '2026-12-20',
                CODE,
                [],
            ),
        ).toEqual(new Map());
        expect(kpiDayValue.findMany).not.toHaveBeenCalled();
    });

    it('чтение: день → сотрудник → число (Decimal → number)', async () => {
        const { repository, kpiDayValue } = setup([
            {
                day: dbDay('2026-12-19'),
                userId: 11,
                value: new Prisma.Decimal(2),
            },
            {
                day: dbDay('2026-12-20'),
                userId: 11,
                value: new Prisma.Decimal(5),
            },
            {
                day: dbDay('2026-12-20'),
                userId: 12,
                value: new Prisma.Decimal(0),
            },
        ]);
        const values = await repository.findRange(
            7n,
            '2026-12-18',
            '2026-12-20',
            CODE,
            [11, 12],
        );
        expect(values.get('2026-12-19')).toEqual(new Map([[11, 2]]));
        expect(values.get('2026-12-20')).toEqual(
            new Map([
                [11, 5],
                [12, 0],
            ]),
        );
        expect(values.has('2026-12-18')).toBe(false);
        expect(kpiDayValue.findMany).toHaveBeenCalledWith({
            where: {
                portalId: 7n,
                code: CODE,
                day: { gte: dbDay('2026-12-18'), lte: dbDay('2026-12-20') },
                userId: { in: [11, 12] },
            },
            select: { day: true, userId: true, value: true },
        });
    });

    it('снимок дня снят — есть хоть одно значение кода (одна строка, только id)', async () => {
        const taken = setup([{ id: 'x' }]);
        expect(await taken.repository.hasDay(7n, '2026-12-20', CODE)).toBe(
            true,
        );
        expect(taken.kpiDayValue.findFirst).toHaveBeenCalledWith({
            where: { portalId: 7n, day: dbDay('2026-12-20'), code: CODE },
            select: { id: true },
        });
        const none = setup();
        expect(await none.repository.hasDay(7n, '2026-12-20', CODE)).toBe(
            false,
        );
    });
});
