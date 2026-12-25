import { CALL_CLASS, getCallContext } from '@lib/core';
import { DayStoreScheduledTopUpService } from '../services/day-store-scheduled-top-up.service';

/** Москва (UTC+3): 12:00 UTC = 15:00 местного. */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-22T12:00:00Z');

interface SetupOptions {
    schedules?: { domain: string; intervalMin: number }[];
    /** Рабочее ли время в момент: по умолчанию — рабочее. */
    working?: (at: Date) => boolean;
    /** Моменты последней удачной и неудачной дочитки за сегодня. */
    success?: Date | null;
    failure?: Date | null;
    /** Фоновая полоса портала занята соседом. */
    laneBusy?: boolean;
    /** Сколько ждёт полёт дочитки (по умолчанию — готов сразу). */
    flight?: () => Promise<unknown>;
}

const setup = (options: SetupOptions = {}) => {
    const modes = {
        topUpSchedules: jest.fn(() =>
            Promise.resolve(
                options.schedules ?? [{ domain: DOMAIN, intervalMin: 10 }],
            ),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const syncs = {
        findDay: jest.fn((_portal: bigint, _day: string, source: string) => {
            const at =
                source === 'topup'
                    ? options.success
                    : (options.failure ?? null);
            return Promise.resolve(at ? { attemptedAt: at } : null);
        }),
    };
    const start = jest.fn(() =>
        (options.flight ?? (() => Promise.resolve({})))(),
    );
    const registry = { of: jest.fn(() => ({ start })) };
    const workingHours = {
        isWorkingTime: jest.fn((_domain: string, at: Date) =>
            Promise.resolve(options.working ? options.working(at) : true),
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
    const service = new DayStoreScheduledTopUpService(
        modes as never,
        portals as never,
        syncs as never,
        registry as never,
        workingHours as never,
        lane as never,
    );
    return { service, start, registry, workingHours, modes, lane };
};

const minutesAgo = (minutes: number): Date =>
    new Date(NOW.getTime() - minutes * 60_000);

describe('DayStoreScheduledTopUpService (дочитка записей по расписанию)', () => {
    it('рабочее время, попытки старше интервала — дочитка записей через реестр', async () => {
        const { service, start, registry } = setup({
            success: minutesAgo(11),
        });
        expect(await service.runDue(NOW)).toEqual([DOMAIN]);
        expect(registry.of).toHaveBeenCalledWith('events');
        expect(start).toHaveBeenCalledWith(DOMAIN, 'schedule');
    });

    it('попыток за сегодня ещё не было — запускаем', async () => {
        const { service, start } = setup();
        expect(await service.runDue(NOW)).toEqual([DOMAIN]);
        expect(start).toHaveBeenCalledTimes(1);
    });

    it('свежая попытка (моложе интервала) — пропуск; свежая НЕУДАЧНАЯ тоже считается попыткой', async () => {
        const fresh = setup({ success: minutesAgo(3) });
        expect(await fresh.service.runDue(NOW)).toEqual([]);
        const failed = setup({
            success: minutesAgo(40),
            failure: minutesAgo(4),
        });
        expect(await failed.service.runDue(NOW)).toEqual([]);
        expect(fresh.start).not.toHaveBeenCalled();
        expect(failed.start).not.toHaveBeenCalled();
    });

    it('интервал портала: 30 минут — попытка 20 минут назад ещё свежая', async () => {
        const { service, start } = setup({
            schedules: [{ domain: DOMAIN, intervalMin: 30 }],
            success: minutesAgo(20),
        });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(start).not.toHaveBeenCalled();
    });

    it('интервал 0 — по расписанию не подтягиваем, даже в рабочее время', async () => {
        const { service, start, workingHours } = setup({
            schedules: [{ domain: DOMAIN, intervalMin: 0 }],
        });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(start).not.toHaveBeenCalled();
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('ночью (вне окна 05:00–23:00 по поясу портала) календарь не спрашиваем', async () => {
        const { service, start, workingHours } = setup();
        const lateNight = new Date('2026-12-22T21:30:00Z'); // 00:30 МСК
        const earlyNight = new Date('2026-12-22T01:00:00Z'); // 04:00 МСК
        expect(await service.runDue(lateNight)).toEqual([]);
        expect(await service.runDue(earlyNight)).toEqual([]);
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
    });

    it('свежая попытка — календарь не спрашиваем', async () => {
        const { service, workingHours } = setup({ success: minutesAgo(3) });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(workingHours.isWorkingTime).not.toHaveBeenCalled();
    });

    it('в окне и попытка старая — календарь спрашиваем', async () => {
        const { service, workingHours } = setup({ success: minutesAgo(30) });
        expect(await service.runDue(NOW)).toEqual([DOMAIN]);
        expect(workingHours.isWorkingTime).toHaveBeenCalled();
    });

    it('календарь спрашиваем фоновым классом', async () => {
        const { service, workingHours } = setup();
        let seen: string | undefined;
        workingHours.isWorkingTime.mockImplementation(() => {
            seen = getCallContext().callClass;
            return Promise.resolve(true);
        });
        await service.runDue(NOW);
        expect(seen).toBe(CALL_CLASS.background);
    });

    it('нет порталов в режиме on — ничего', async () => {
        const { service, start } = setup({ schedules: [] });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(start).not.toHaveBeenCalled();
    });

    it('нерабочее время — пропуск; за час до начала рабочего дня — запускаем', async () => {
        // Рабочий день 09:00–18:00 МСК = 06:00–15:00 UTC.
        const working = (at: Date): boolean => {
            const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
            return hour >= 6 && hour < 15;
        };
        const night = new Date('2026-12-22T03:00:00Z'); // 06:00 МСК
        const early = new Date('2026-12-22T05:30:00Z'); // 08:30 МСК: до начала 30 мин
        const evening = new Date('2026-12-22T16:00:00Z'); // 19:00 МСК
        const closed = setup({ working });
        expect(await closed.service.runDue(night)).toEqual([]);
        expect(await closed.service.runDue(evening)).toEqual([]);
        expect(closed.start).not.toHaveBeenCalled();
        const soon = setup({ working });
        expect(await soon.service.runDue(early)).toEqual([DOMAIN]);
        expect(soon.start).toHaveBeenCalledTimes(1);
    });

    it('запуск — под фоновой полосой портала, только вид «записи»', async () => {
        const { service, lane, registry } = setup();
        await service.runDue(NOW);
        expect(lane.tryRun).toHaveBeenCalledWith(DOMAIN, expect.any(Function), {
            queueIfBusy: true,
        });
        expect(registry.of).toHaveBeenCalledTimes(1);
        expect(registry.of).toHaveBeenCalledWith('events');
    });

    it('полоса занята — портал пропущен в этом тике: дочитка не запущена, в запущенные не попал', async () => {
        const { service, start } = setup({ laneBusy: true });
        expect(await service.runDue(NOW)).toEqual([]);
        expect(start).not.toHaveBeenCalled();
    });

    it('полоса держится до конца полёта дочитки', async () => {
        let finish: () => void = () => undefined;
        const events: string[] = [];
        const { service, lane } = setup({
            flight: () =>
                new Promise(resolve => {
                    events.push('полёт идёт');
                    finish = () => resolve({});
                }),
        });
        lane.tryRun.mockImplementation(async (_d, work) => {
            const value = await work();
            events.push('полоса снята');
            return { ran: true, value };
        });

        const running = service.runDue(NOW);
        await new Promise(resolve => setImmediate(resolve));
        expect(events).toEqual(['полёт идёт']);

        finish();
        expect(await running).toEqual([DOMAIN]);
        expect(events).toEqual(['полёт идёт', 'полоса снята']);
    });

    it('порталы идут по одному, сбой одного не мешает остальным', async () => {
        const other = 'gsirk.bitrix24.ru';
        const order: string[] = [];
        const { service, start } = setup({
            schedules: [
                { domain: DOMAIN, intervalMin: 10 },
                { domain: other, intervalMin: 10 },
            ],
        });
        start.mockImplementationOnce(() => Promise.reject(new Error('сбой')));
        start.mockImplementation((domain?: unknown) => {
            order.push(String(domain));
            return Promise.resolve({});
        });
        const launched = await service.runDue(NOW);
        expect(launched).toEqual([other]);
        expect(order).toEqual([other]);
    });
});
