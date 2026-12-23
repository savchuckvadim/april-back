import { Logger } from '@nestjs/common';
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
    /** Сбой чтения структуры отделов (ростер). */
    structureError?: Error;
    /** Фоновая полоса портала занята соседом. */
    laneBusy?: boolean;
    /** Домены, по которым идёт дочитка хранилища (любого вида). */
    topUpRunning?: string[];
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
        get: jest.fn<Promise<unknown>, [string, string?]>(domain =>
            Promise.resolve(state.get(domain) ?? null),
        ),
        set: jest.fn((domain: string, _key: string, data: unknown) => {
            state.set(domain, data);
            return Promise.resolve();
        }),
        guarded: jest.fn((superseded: () => Promise<boolean>) => ({
            superseded,
        })),
    };
    const workingHours = {
        isWorkingTime: jest.fn((_domain: string, at: Date) =>
            Promise.resolve(options.working ? options.working(at) : true),
        ),
    };
    const structure = {
        getStructure: jest.fn(() =>
            options.structureError
                ? Promise.reject(options.structureError)
                : Promise.resolve({
                      salesDepartments: [
                          { allUsers: [{ ID: '1' }, { ID: '2' }, { ID: '1' }] },
                      ],
                  }),
        ),
    };
    const lane = {
        tryRun: jest.fn(
            async (_domain: string, work: () => Promise<unknown>) =>
                options.laneBusy
                    ? { ran: false }
                    : { ran: true, value: await work() },
        ),
    };
    const topUps = {
        hasRunning: jest.fn((domain: string) =>
            (options.topUpRunning ?? []).includes(domain),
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
        lane as never,
        topUps as never,
        undefined as never,
    );
    return { service, partitions, workingHours, lane, topUps };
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
        expect(await service.runDue(() => NOW)).toEqual([A]);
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
        expect(await old.service.runDue(() => NOW)).toEqual([A]);
        // Попытка в начале + отметка удачного обновления в конце.
        expect(old.partitions.set).toHaveBeenCalledTimes(2);
        expect(old.partitions.set.mock.calls[0][2]).toEqual({
            at: NOW.toISOString(),
            okAt: undefined,
        });

        const fresh = setup({ attempts: { [A]: minutesAgo(10) } });
        expect(await fresh.service.runDue(() => NOW)).toEqual([]);
        expect(fresh.partitions.set).not.toHaveBeenCalled();
    });

    it('TTL снимка «просрочено» — два интервала, но не больше 2 часов', async () => {
        const { service } = setup({
            schedules: [{ domain: A, intervalMin: 120 }],
        });
        await service.runDue(() => NOW);
        expect(refreshToday.mock.calls[0][0].overdueTtlSeconds).toBe(2 * 3600);
    });

    it('нерабочее время — пропуск; за час до начала — запуск', async () => {
        const closed = setup({ working: () => false });
        expect(await closed.service.runDue(() => NOW)).toEqual([]);

        const soon = setup({
            working: at => at.getTime() > NOW.getTime() + 30 * 60_000,
        });
        expect(await soon.service.runDue(() => NOW)).toEqual([A]);
    });

    it('вне грубого окна часов портала (ночь) — календарь даже не спрашивается', async () => {
        const night = new Date('2026-12-22T00:30:00Z'); // 03:30 МСК
        const { service, workingHours } = setup();
        expect(await service.runDue(() => night)).toEqual([]);
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('портал без расписания (режим не on или интервал 0) в список не попадает — ничего не делается', async () => {
        const { service } = setup({ schedules: [] });
        expect(await service.runDue(() => NOW)).toEqual([]);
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

        expect(await service.runDue(() => NOW)).toEqual([B]);
        expect(order).toEqual(['refresh']);
        expect(maxActive).toBe(1);
    });

    it('удачное обновление пишет okAt; упавшее — только попытку, okAt прежний', async () => {
        const ok = setup();
        await ok.service.runDue(() => NOW);
        const last = ok.partitions.set.mock.calls.at(-1)?.[2] as {
            at: string;
            okAt?: string;
        };
        expect(last.at).toBe(NOW.toISOString());
        expect(last.okAt).toEqual(expect.any(String));

        initUseCase.mockRejectedValueOnce(new Error('сбой'));
        const failed = setup();
        await failed.service.runDue(() => NOW);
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
        await service.runDue(() => NOW);
        expect(context?.callClass).toBe('background');
        expect(context?.source).toBe('cron:kpi-digest-refresh');
        expect(context?.awaitedByPerson).toBeUndefined();
    });

    it('проход портала — под его фоновой полосой (ключ по домену)', async () => {
        const { service, lane } = setup();
        await service.runDue(() => NOW);
        expect(lane.tryRun).toHaveBeenCalledWith(A, expect.any(Function), {
            yieldToQueue: true,
        });
    });

    it('полоса занята — портал пропущен без записи попытки и без работы; следующий тик пробует снова', async () => {
        const debug = jest
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => undefined);
        const busy = setup({ laneBusy: true });
        expect(await busy.service.runDue(() => NOW)).toEqual([]);
        expect(busy.partitions.set).not.toHaveBeenCalled();
        expect(initUseCase).not.toHaveBeenCalled();
        expect(debug).toHaveBeenCalledWith(expect.stringContaining(A));

        const next = setup();
        expect(await next.service.runDue(() => NOW)).toEqual([A]);
        debug.mockRestore();
    });

    it('идёт дочитка хранилища портала (любой вид) — пропуск без записи попытки, полоса при этом освобождается', async () => {
        const debug = jest
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => undefined);
        const { service, partitions, topUps, lane } = setup({
            topUpRunning: [A],
        });
        let released = false;
        lane.tryRun.mockImplementation(async (_d, work) => {
            const value = await work();
            released = true;
            return { ran: true, value };
        });

        expect(await service.runDue(() => NOW)).toEqual([]);

        expect(topUps.hasRunning).toHaveBeenCalledWith(A);
        expect(partitions.set).not.toHaveBeenCalled();
        expect(refreshToday).not.toHaveBeenCalled();
        expect(released).toBe(true);
        expect(debug).toHaveBeenCalledWith(expect.stringContaining(A));
        debug.mockRestore();
    });

    it('у одного портала занято, у другого свободно — второй обновляется', async () => {
        const { service, lane } = setup({
            schedules: [
                { domain: A, intervalMin: 15 },
                { domain: B, intervalMin: 15 },
            ],
            topUpRunning: [A],
        });
        expect(await service.runDue(() => NOW)).toEqual([B]);
        expect(lane.tryRun).toHaveBeenCalledTimes(2);
    });

    it('сбой структуры отделов не срывает обновление: пустой ростер, предупреждение', async () => {
        const { service } = setup({
            structureError: new Error('структура недоступна'),
        });
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);

        expect(await service.runDue(() => NOW)).toEqual([A]);

        expect(refreshToday.mock.calls[0][0]).toEqual(
            expect.objectContaining({ roster: [] }),
        );
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(A));
        warn.mockRestore();
    });

    it('«сейчас» берётся заново для каждого портала', async () => {
        const later = new Date(NOW.getTime() + 90_000);
        const clock = jest
            .fn<Date, []>()
            .mockReturnValueOnce(NOW)
            .mockReturnValue(later);
        const { service } = setup({
            schedules: [
                { domain: A, intervalMin: 15 },
                { domain: B, intervalMin: 15 },
            ],
        });

        expect(await service.runDue(clock)).toEqual([A, B]);

        const nows = refreshToday.mock.calls.map(
            call => (call[0] as unknown as { now: Date }).now,
        );
        expect(nows).toEqual([NOW, later]);
    });

    it('фон пишет части через кэш под защитой «Пересчитать»', async () => {
        const { service, partitions } = setup();
        await service.runDue(() => NOW);
        expect(partitions.guarded).toHaveBeenCalledTimes(1);
        const passed = initUseCase.mock.calls[0][2] as {
            superseded: unknown;
        };
        expect(typeof passed.superseded).toBe('function');
    });

    it('защита: пропуск записи, только если отметка по сегодняшнему дню портала новее начала прохода', async () => {
        const { service, partitions } = setup();
        await service.runDue(() => NOW);
        const passed = initUseCase.mock.calls[0][2] as {
            superseded: () => Promise<boolean>;
        };
        const stamps = new Map<string, number>();
        partitions.get.mockImplementation((_d: string, key?: string) =>
            Promise.resolve(
                key !== undefined && stamps.has(key)
                    ? { at: stamps.get(key) }
                    : null,
            ),
        );

        expect(await passed.superseded()).toBe(false);
        // отметка по другому дню — не считается
        stamps.set('recount:2026-12-21', NOW.getTime() + 1000);
        expect(await passed.superseded()).toBe(false);
        // отметка по сегодняшнему дню, но до начала прохода
        stamps.set('recount:2026-12-22', NOW.getTime() - 1000);
        expect(await passed.superseded()).toBe(false);
        stamps.set('recount:2026-12-22', NOW.getTime() + 1000);
        expect(await passed.superseded()).toBe(true);
    });
});
