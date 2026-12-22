import { getCallContext } from '@lib/core/call-context';
import { DigestRefreshService } from '../services/digest-refresh.service';
import type { DigestRefreshSchedule } from '../services/digest-refresh-settings.reader';

const refreshToday = jest.fn<
    Promise<unknown>,
    [{ overdueTtlSeconds: number }]
>();
const initUseCase = jest.fn<Promise<void>, unknown[]>();

jest.mock('../use-cases/digest.use-case', () => ({
    DigestUseCase: jest.fn().mockImplementation(() => ({
        init: (...args: unknown[]): Promise<void> => initUseCase(...args),
        refreshToday: (options: {
            overdueTtlSeconds: number;
        }): Promise<unknown> => refreshToday(options),
    })),
}));

const A = 'a.bitrix24.ru';
const B = 'b.bitrix24.ru';
/** 12:00 по Москве: окно и рабочее время. */
const NOW = new Date('2026-12-22T09:00:00Z');

interface Options {
    schedules?: DigestRefreshSchedule[];
    /** Домен → время последней попытки. */
    attempts?: Record<string, Date>;
    working?: (at: Date) => boolean;
}

const setup = (options: Options = {}) => {
    const state = new Map<string, unknown>(
        Object.entries(options.attempts ?? {}).map(([domain, at]) => [
            domain,
            { at: at.toISOString() },
        ]),
    );
    const settings = {
        schedules: jest.fn(() =>
            Promise.resolve(
                options.schedules ?? [{ domain: A, intervalMin: 15 }],
            ),
        ),
    };
    const partitions = {
        get: jest.fn((domain: string) =>
            Promise.resolve(state.get(domain) ?? null),
        ),
        set: jest.fn((domain: string, _key: string, data: unknown) => {
            state.set(domain, data);
            return Promise.resolve();
        }),
    };
    const workingHours = {
        isWorkingTime: jest.fn((_domain: string, at: Date) =>
            Promise.resolve(options.working ? options.working(at) : true),
        ),
    };
    const structure = {
        getStructure: jest.fn(() =>
            Promise.resolve({
                salesDepartments: [
                    { allUsers: [{ ID: '1' }, { ID: '2' }, { ID: '1' }] },
                ],
            }),
        ),
    };
    const service = new DigestRefreshService(
        settings as never,
        partitions as never,
        {} as never,
        structure as never,
        workingHours as never,
        {} as never,
        {} as never,
        {} as never,
    );
    return { service, partitions, workingHours };
};

const minutesAgo = (minutes: number) =>
    new Date(NOW.getTime() - minutes * 60_000);

beforeEach(() => {
    refreshToday.mockReset().mockResolvedValue({});
    initUseCase.mockReset().mockResolvedValue(undefined);
});

describe('DigestRefreshService (обновление готовой копии по расписанию)', () => {
    it('попыток не было — обновляет: день портала, ростер, порог свежести, TTL снимка', async () => {
        const { service } = setup();
        expect(await service.runDue(NOW)).toEqual([A]);
        expect(refreshToday).toHaveBeenCalledWith({
            date: '2026-12-22',
            now: NOW,
            freshSince: NOW.getTime() - 3 * 60_000,
            roster: [1, 2],
            overdueTtlSeconds: 30 * 60,
        });
    });

    it('интервал: попытка старше — запуск, моложе — пропуск; попытка пишется в начале', async () => {
        const old = setup({ attempts: { [A]: minutesAgo(16) } });
        expect(await old.service.runDue(NOW)).toEqual([A]);
        // Попытка в начале + отметка удачного обновления в конце.
        expect(old.partitions.set).toHaveBeenCalledTimes(2);
        expect(old.partitions.set.mock.calls[0][2]).toEqual({
            at: NOW.toISOString(),
            okAt: undefined,
        });

        const fresh = setup({ attempts: { [A]: minutesAgo(10) } });
        expect(await fresh.service.runDue(NOW)).toEqual([]);
        expect(fresh.partitions.set).not.toHaveBeenCalled();
    });

    it('TTL снимка «просрочено» — два интервала, но не больше 2 часов', async () => {
        const { service } = setup({
            schedules: [{ domain: A, intervalMin: 120 }],
        });
        await service.runDue(NOW);
        expect(refreshToday.mock.calls[0][0].overdueTtlSeconds).toBe(2 * 3600);
    });

    it('нерабочее время — пропуск; за час до начала — запуск', async () => {
        const closed = setup({ working: () => false });
        expect(await closed.service.runDue(NOW)).toEqual([]);

        const soon = setup({
            working: at => at.getTime() > NOW.getTime() + 30 * 60_000,
        });
        expect(await soon.service.runDue(NOW)).toEqual([A]);
    });

    it('вне грубого окна часов портала (ночь) — календарь даже не спрашивается', async () => {
        const night = new Date('2026-12-22T00:30:00Z'); // 03:30 МСК
        const { service, workingHours } = setup();
        expect(await service.runDue(night)).toEqual([]);
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('портал без расписания (режим не on или интервал 0) в список не попадает — ничего не делается', async () => {
        const { service } = setup({ schedules: [] });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(refreshToday).not.toHaveBeenCalled();
    });

    it('порталы по одному; ошибка одного не валит остальных', async () => {
        const order: string[] = [];
        let active = 0;
        let maxActive = 0;
        refreshToday.mockImplementation(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            order.push('refresh');
            await Promise.resolve();
            active -= 1;
        });
        initUseCase.mockImplementationOnce(() =>
            Promise.reject(new Error('Битрикс недоступен')),
        );
        const { service } = setup({
            schedules: [
                { domain: A, intervalMin: 15 },
                { domain: B, intervalMin: 15 },
            ],
        });

        expect(await service.runDue(NOW)).toEqual([B]);
        expect(order).toEqual(['refresh']);
        expect(maxActive).toBe(1);
    });

    it('удачное обновление пишет okAt; упавшее — только попытку, okAt прежний', async () => {
        const ok = setup();
        await ok.service.runDue(NOW);
        const last = ok.partitions.set.mock.calls.at(-1)?.[2] as {
            at: string;
            okAt?: string;
        };
        expect(last.at).toBe(NOW.toISOString());
        expect(last.okAt).toEqual(expect.any(String));

        initUseCase.mockRejectedValueOnce(new Error('сбой'));
        const failed = setup();
        await failed.service.runDue(NOW);
        expect(failed.partitions.set).toHaveBeenCalledTimes(1);
        expect(
            (failed.partitions.set.mock.calls[0][2] as { okAt?: string }).okAt,
        ).toBeUndefined();
    });

    it('работа — фон: без признака «ждёт человек»', async () => {
        let context: ReturnType<typeof getCallContext> | undefined;
        refreshToday.mockImplementation(() => {
            context = getCallContext();
            return Promise.resolve({});
        });
        const { service } = setup();
        await service.runDue(NOW);
        expect(context?.callClass).toBe('background');
        expect(context?.source).toBe('cron:kpi-digest-refresh');
        expect(context?.awaitedByPerson).toBeUndefined();
    });
});
