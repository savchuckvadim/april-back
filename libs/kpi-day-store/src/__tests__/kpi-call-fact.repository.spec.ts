import { KpiCallFactRepository } from '../repositories/kpi-call-fact.repository';
import {
    emptyKpiCallCounts,
    type KpiCallHourInput,
} from '../types/kpi-call-fact.type';

const dbDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

const hour = (
    day: string,
    value: number,
    userId = 7,
    callsAll = 1,
): KpiCallHourInput => ({
    day,
    hour: value,
    userId,
    ...emptyKpiCallCounts(),
    callsAll,
});

const setup = () => {
    const kpiCallFact = {
        deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
        createMany: jest.fn(() => Promise.resolve({ count: 0 })),
        findMany: jest.fn(() =>
            Promise.resolve([{ day: dbDay('2026-12-14') }]),
        ),
        groupBy: jest.fn(() =>
            Promise.resolve([
                {
                    userId: 7,
                    _sum: {
                        callsAll: 5,
                        calls30: 3,
                        calls60: null,
                        calls180: 1,
                        calls300: 0,
                        calls600: 0,
                        secondsIn: 120,
                        secondsOut: 300,
                    },
                },
            ]),
        ),
        aggregate: jest.fn(() => Promise.resolve({ _sum: { callsAll: 42 } })),
    };
    const prisma = {
        kpiCallFact,
        $transaction: jest.fn(
            <T>(
                work: (tx: { kpiCallFact: typeof kpiCallFact }) => Promise<T>,
            ) => work({ kpiCallFact }),
        ),
    };
    return {
        repository: new KpiCallFactRepository(prisma as never),
        kpiCallFact,
        prisma,
    };
};

describe('KpiCallFactRepository', () => {
    it('замена дня: удалить строки дня и вставить заново одной транзакцией; чужие дни отброшены', async () => {
        const { repository, kpiCallFact, prisma } = setup();
        const syncedAt = new Date('2026-12-15T02:30:00Z');
        const written = await repository.replaceDay(
            1n,
            '2026-12-14',
            [
                hour('2026-12-14', 9),
                hour('2026-12-14', 10, 8),
                hour('2026-12-15', 0),
            ],
            syncedAt,
        );
        expect(written).toBe(2);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(kpiCallFact.deleteMany).toHaveBeenCalledWith({
            where: { portalId: 1n, day: dbDay('2026-12-14') },
        });
        const calls = kpiCallFact.createMany.mock.calls as unknown as [
            { data: { id: string; hour: number; syncedAt: Date }[] },
        ][];
        const data = calls[0][0].data;
        expect(data.map(item => item.hour)).toEqual([9, 10]);
        expect(data[0].id).toMatch(/^[0-9a-f-]{36}$/);
        expect(data[0].syncedAt).toBe(syncedAt);
    });

    it('замена часов дочитки: с отметки и дальше целиком, строки раньше отметки отброшены, дни — лежавшие и новые', async () => {
        const { repository, kpiCallFact } = setup();
        const days = await repository.replaceFromHour(
            1n,
            { day: '2026-12-14', hour: 22 },
            [
                hour('2026-12-14', 21),
                hour('2026-12-14', 23),
                hour('2026-12-15', 1),
            ],
        );
        expect(kpiCallFact.deleteMany).toHaveBeenCalledWith({
            where: {
                portalId: 1n,
                OR: [
                    { day: dbDay('2026-12-14'), hour: { gte: 22 } },
                    { day: { gt: dbDay('2026-12-14') } },
                ],
            },
        });
        const calls = kpiCallFact.createMany.mock.calls as unknown as [
            { data: { hour: number }[] },
        ][];
        expect(calls[0][0].data.map(item => item.hour)).toEqual([23, 1]);
        expect(days).toEqual(['2026-12-14', '2026-12-15']);
    });

    it('суммы периода по сотрудникам: пустая сумма — 0; сотрудников нет — без запроса', async () => {
        const { repository, kpiCallFact } = setup();
        const sums = await repository.sumByUsers({
            portalId: 1n,
            from: '2026-12-01',
            to: '2026-12-14',
            userIds: [7, 8],
        });
        expect(kpiCallFact.groupBy).toHaveBeenCalledWith(
            expect.objectContaining({
                by: ['userId'],
                where: {
                    portalId: 1n,
                    day: { gte: dbDay('2026-12-01'), lte: dbDay('2026-12-14') },
                    userId: { in: [7, 8] },
                },
            }),
        );
        expect(sums.get(7)).toEqual(
            expect.objectContaining({
                callsAll: 5,
                calls60: 0,
                secondsOut: 300,
            }),
        );
        expect(sums.has(8)).toBe(false);
        kpiCallFact.groupBy.mockClear();
        await repository.sumByUsers({
            portalId: 1n,
            from: '2026-12-01',
            to: '2026-12-14',
            userIds: [],
        });
        expect(kpiCallFact.groupBy).not.toHaveBeenCalled();
    });

    it('часы дня по всем сотрудникам (дайджест): все счётчики, порядок — час, сотрудник; день — строкой', async () => {
        const { repository, kpiCallFact } = setup();
        kpiCallFact.findMany.mockResolvedValueOnce([
            {
                ...hour('2026-12-14', 9, 8, 4),
                day: dbDay('2026-12-14'),
                callsAnswered: 2,
            },
        ] as never);
        const rows = await repository.findDayHours(1n, '2026-12-14');
        expect(kpiCallFact.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { portalId: 1n, day: dbDay('2026-12-14') },
                orderBy: [{ hour: 'asc' }, { userId: 'asc' }],
            }),
        );
        const calls = kpiCallFact.findMany.mock.calls as unknown as [
            { select: Record<string, boolean> },
        ][];
        expect(Object.keys(calls[0][0].select).sort()).toEqual(
            [
                'day',
                'hour',
                'userId',
                ...Object.keys(emptyKpiCallCounts()),
            ].sort(),
        );
        expect(rows).toEqual([
            { ...hour('2026-12-14', 9, 8, 4), callsAnswered: 2 },
        ]);
    });

    it('звонков за день — сумма callsAll', async () => {
        const { repository } = setup();
        expect(await repository.countDayCalls(1n, '2026-12-14')).toBe(42);
    });

    it('звонков по часам с отметки — ключ «день|час» (защита дочитки)', async () => {
        const { repository, kpiCallFact } = setup();
        kpiCallFact.groupBy.mockResolvedValueOnce([
            { day: dbDay('2026-12-14'), hour: 12, _sum: { callsAll: 5 } },
            { day: dbDay('2026-12-14'), hour: 13, _sum: { callsAll: null } },
        ] as never);
        const totals = await repository.hourCallTotals(1n, {
            day: '2026-12-14',
            hour: 12,
        });
        expect(kpiCallFact.groupBy).toHaveBeenCalledWith(
            expect.objectContaining({
                by: ['day', 'hour'],
                where: {
                    portalId: 1n,
                    OR: [
                        { day: dbDay('2026-12-14'), hour: { gte: 12 } },
                        { day: { gt: dbDay('2026-12-14') } },
                    ],
                },
            }),
        );
        expect([...totals]).toEqual([
            ['2026-12-14|12', 5],
            ['2026-12-14|13', 0],
        ]);
    });

    it('строка часа пишет и колонки эфира', async () => {
        const { repository, kpiCallFact } = setup();
        await repository.replaceDay(1n, '2026-12-14', [
            {
                ...hour('2026-12-14', 9),
                callsAnswered: 3,
                callsIn: 1,
                callsOut: 2,
                secondsAll: 99,
            },
        ]);
        const calls = kpiCallFact.createMany.mock.calls as unknown as [
            { data: Record<string, unknown>[] },
        ][];
        expect(calls[0][0].data[0]).toEqual(
            expect.objectContaining({
                callsAnswered: 3,
                callsIn: 1,
                callsOut: 2,
                secondsAll: 99,
            }),
        );
    });
});
