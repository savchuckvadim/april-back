import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { PlanMirrorProcessor } from '../queue/plan-mirror.processor';
import { PlanMirrorCalendarWaitService } from '../services/plan-mirror-calendar-wait.service';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import {
    PlanMirrorBusyError,
    type PlanMirrorOutcome,
} from '../services/plan-mirror.service';
import { PlanCalendarUnavailableError } from '../services/plan-work-calendar.service';
import {
    PLAN_MIRROR_BUSY_DELAY_MS,
    PLAN_MIRROR_CALENDAR_DELAY_MS,
    PLAN_MIRROR_CALENDAR_MAX_WAIT_MS,
    PLAN_MIRROR_JOB_OPTIONS,
} from '../constants/plan-days.const';
import type {
    PlanMirrorJob,
    PlanMirrorJobKind,
} from '../constants/plan-mirror.const';
import { memoryRedis } from './plan-mirror-redis.fixture';

const DOMAIN = 'alfacentr.bitrix24.ru';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-12-16T09:00:00.000Z');
const SINCE_KEY = `kpi-plans:mirror-calendar-since:${DOMAIN}`;
/** Шаг воркера в симуляции и как часто правят нормы. */
const TICK_MS = 5 * MINUTE;
const EDIT_EVERY_MS = 20 * MINUTE;

const jobId = (round: number): string => `kpi-plan-mirror:${DOMAIN}:${round}`;
const iso = (time: number): string => new Date(time).toISOString();
const calendarDown = (): PlanCalendarUnavailableError =>
    new PlanCalendarUnavailableError('календарь РФ 2026');
const mirrorMock = () => jest.fn<Promise<PlanMirrorOutcome>, [string]>();

/** Задача в очереди-имитации Bull. */
interface QueuedJob {
    data: PlanMirrorJob;
    delay: number;
    runAt: number;
    active: boolean;
}

/**
 * Портал с воркером зеркала поверх очереди как у Bull: jobId занят, пока
 * задача ждёт, отложена или идёт, — постановка с тем же jobId возвращает
 * существующую задачу (новая не добавляется); выполненная удаляется
 * (removeOnComplete). Redis в памяти — круги и момент первого отказа
 * календаря; время — фиктивное.
 */
function mirrorWorld(mirror: ReturnType<typeof mirrorMock>) {
    const jobs = new Map<string, QueuedJob>();
    const dispatch = jest.fn(
        (
            _queue: string,
            _name: string,
            data: PlanMirrorJob,
            id: string,
            opts: { delay?: number },
        ) => {
            if (!jobs.has(id)) {
                const delay = opts.delay ?? 0;
                jobs.set(id, {
                    data,
                    delay,
                    runAt: Date.now() + delay,
                    active: false,
                });
            }
            return Promise.resolve({});
        },
    );
    const redis = memoryRedis();
    const queue = new PlanMirrorQueue(
        { dispatch } as never,
        redis.service as never,
    );
    const processor = new PlanMirrorProcessor(
        { mirror } as never,
        { enabled: jest.fn().mockResolvedValue(true) } as never,
        queue,
        new PlanMirrorCalendarWaitService(redis.service as never),
    );

    /** Воркер берёт задачу (её jobId занят, пока она идёт) и выполняет. */
    async function run(id: string): Promise<void> {
        const job = jobs.get(id);
        if (!job) throw new Error(`Нет задачи ${id}`);
        job.active = true;
        try {
            await processor.handle({
                data: job.data,
                opts: { attempts: PLAN_MIRROR_JOB_OPTIONS.attempts },
                attemptsMade: 0,
            } as unknown as Job<PlanMirrorJob>);
        } finally {
            jobs.delete(id);
        }
    }

    /** Выполнить созревшие задачи. */
    async function runDue(): Promise<void> {
        const due = [...jobs]
            .filter(([, job]) => !job.active && job.runAt <= Date.now())
            .map(([id]) => id);
        for (const id of due) await run(id);
    }

    return {
        jobs,
        redis,
        run,
        runDue,
        /** Правка нормы (или иная постановка) — зеркало портала в очередь. */
        edit: (kind: PlanMirrorJobKind = 'edit'): Promise<boolean> =>
            queue.enqueue(DOMAIN, kind),
        dispatchedIds: (): string[] => dispatch.mock.calls.map(call => call[3]),
    };
}
type MirrorWorld = ReturnType<typeof mirrorWorld>;

const spyWarn = () =>
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
const spyLog = () =>
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

/** Тексты тревог в Telegram (warn с `telegram: true`). */
const telegramAlerts = (warn: ReturnType<typeof spyWarn>): string[] =>
    warn.mock.calls
        .filter(
            ([, meta]) =>
                (meta as { telegram?: boolean } | undefined)?.telegram === true,
        )
        .map(([message]) => message as string);

const advance = (ms: number): void => jest.setSystemTime(Date.now() + ms);
/** Дать воркерам дойти до ближайшего настоящего ожидания. */
const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

/**
 * Сбой длится до `START + untilMs`: каждые 5 минут — созревшие задачи,
 * раз в 20 минут — правка нормы. После каждого шага у портала не больше
 * одной ждущей задачи.
 */
async function simulate(world: MirrorWorld, untilMs: number): Promise<void> {
    while (Date.now() < START + untilMs) {
        if ((Date.now() - START) % EDIT_EVERY_MS === 0) await world.edit();
        await world.runDue();
        expect(world.jobs.size).toBeLessThanOrEqual(1);
        advance(TICK_MS);
    }
}

describe('отсрочка зеркала — jobId текущего круга: у портала одна ждущая задача', () => {
    beforeEach(() => {
        jest.useFakeTimers({
            now: START,
            doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('две отсрочки одного портала в одном круге (два воркера разом: календарь и замок) — одна задача', async () => {
        spyLog();
        spyWarn();
        let release: () => void = () => undefined;
        const gate = new Promise<void>(resolve => {
            release = () => resolve();
        });
        const errors: Error[] = [
            calendarDown(),
            new PlanMirrorBusyError(DOMAIN),
        ];
        const world = mirrorWorld(
            mirrorMock().mockImplementation(async () => {
                const error = errors.shift() ?? new Error('лишний вызов');
                await gate;
                throw error;
            }),
        );

        await world.edit('nightly');
        const first = world.run(jobId(0));
        await flush();
        await world.edit();
        const second = world.run(jobId(1));
        await flush();
        release();
        await Promise.all([first, second]);

        expect(world.dispatchedIds()).toEqual([
            jobId(0),
            jobId(1),
            jobId(2),
            jobId(2),
        ]);
        expect([...world.jobs.keys()]).toEqual([jobId(2)]);
    });

    it('отсрочка воркера и ждущая правка того же круга — одна задача; момент первого отказа календаря не теряется (он в Redis, а не в данных задачи)', async () => {
        spyLog();
        spyWarn();
        const mirror = mirrorMock();
        const world = mirrorWorld(mirror);
        mirror
            .mockImplementationOnce(async () => {
                // Воркер открыл круг 1 — правка во время записи: задача круга 1.
                await world.edit();
                throw calendarDown();
            })
            .mockRejectedValue(calendarDown());

        await world.edit('nightly');
        await world.run(jobId(0));

        expect(world.dispatchedIds()).toEqual([jobId(0), jobId(1), jobId(1)]);
        expect([...world.jobs.entries()]).toEqual([
            [
                jobId(1),
                expect.objectContaining({
                    data: { domain: DOMAIN, kind: 'edit' },
                    delay: 0,
                }),
            ],
        ]);
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(START));

        // Слитая задача правки выполнилась сразу и отложилась сама,
        // окно то же.
        advance(MINUTE);
        await world.run(jobId(1));

        expect([...world.jobs.entries()]).toEqual([
            [
                jobId(2),
                expect.objectContaining({
                    delay: PLAN_MIRROR_CALENDAR_DELAY_MS,
                }),
            ],
        ]);
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(START));
    });

    it('отсрочка не совпадает с jobId своей идущей задачи: воркер открыл новый круг — отсрочка ставится, а не поглощается идущей', async () => {
        spyLog();
        spyWarn();
        const world = mirrorWorld(
            mirrorMock().mockRejectedValue(new PlanMirrorBusyError(DOMAIN)),
        );

        await world.edit();
        await world.run(jobId(0));

        expect(world.dispatchedIds()).toEqual([jobId(0), jobId(1)]);
        expect([...world.jobs.entries()]).toEqual([
            [
                jobId(1),
                expect.objectContaining({
                    data: { domain: DOMAIN, kind: 'edit' },
                    delay: PLAN_MIRROR_BUSY_DELAY_MS,
                }),
            ],
        ]);
    });
});

describe('окно ожидания календаря — общее по порталу (Redis)', () => {
    beforeEach(() => {
        jest.useFakeTimers({
            now: START,
            doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('календарь недоступен 7 часов, правки каждые 20 минут — одна тревога за окно и один проход зеркала раз в 15 минут', async () => {
        spyLog();
        const warn = spyWarn();
        const mirror = mirrorMock().mockRejectedValue(calendarDown());
        const world = mirrorWorld(mirror);

        await simulate(world, 7 * HOUR);

        const alerts = telegramAlerts(warn);
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toContain(`откладывалось с ${iso(START)}`);
        expect(alerts[0]).toContain('календарь РФ 2026');
        // Одна цепочка: 0:00…6:00 каждые 15 минут (25), тревога закрыла
        // окно; правка в 6:20 — новая задача и новое окно: 6:20, 6:35,
        // 6:50 (3).
        expect(mirror).toHaveBeenCalledTimes(28);
        expect(world.redis.store.get(SINCE_KEY)).toBe(
            iso(START + 6 * HOUR + 20 * MINUTE),
        );
    });

    it('после тревоги окно закрыто и задача завершается; правка через 7 часов открывает новое окно — отсрочка на 15 минут без тревоги, следующая тревога — не раньше 6 часов от нового отказа', async () => {
        spyLog();
        const warn = spyWarn();
        const mirror = mirrorMock().mockRejectedValue(calendarDown());
        const world = mirrorWorld(mirror);

        // Первое окно: 0:00…6:00, в 6:00 — тревога; окно закрыто, задач нет.
        await simulate(world, PLAN_MIRROR_CALENDAR_MAX_WAIT_MS + TICK_MS);
        expect(telegramAlerts(warn)).toHaveLength(1);
        expect(world.jobs.size).toBe(0);
        expect(world.redis.store.has(SINCE_KEY)).toBe(false);
        expect(mirror).toHaveBeenCalledTimes(25);

        // Правок не было 7 часов (с тревоги), календарь всё ещё недоступен.
        const reopenAt = START + 13 * HOUR;
        advance(reopenAt - Date.now());
        await world.edit();
        await world.runDue();

        expect(telegramAlerts(warn)).toHaveLength(1);
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(reopenAt));
        expect([...world.jobs.values()]).toEqual([
            expect.objectContaining({
                delay: PLAN_MIRROR_CALENDAR_DELAY_MS,
                runAt: reopenAt + PLAN_MIRROR_CALENDAR_DELAY_MS,
            }),
        ]);

        // До 6 часов от нового отказа — только отсрочки по 15 минут.
        await simulate(
            world,
            reopenAt - START + PLAN_MIRROR_CALENDAR_MAX_WAIT_MS,
        );
        expect(telegramAlerts(warn)).toHaveLength(1);

        // 6 часов от нового отказа — вторая тревога, окно снова закрыто.
        await simulate(
            world,
            reopenAt - START + PLAN_MIRROR_CALENDAR_MAX_WAIT_MS + TICK_MS,
        );
        const alerts = telegramAlerts(warn);
        expect(alerts).toHaveLength(2);
        expect(alerts[1]).toContain(`откладывалось с ${iso(reopenAt)}`);
        expect(world.jobs.size).toBe(0);
        expect(world.redis.store.has(SINCE_KEY)).toBe(false);
        // Второе окно: 13:00…19:00 каждые 15 минут (25).
        expect(mirror).toHaveBeenCalledTimes(50);
    });

    it('запись удалась — момент первого отказа стёрт: сбой через 7 часов начинает окно заново, без тревоги', async () => {
        spyLog();
        const warn = spyWarn();
        const world = mirrorWorld(
            mirrorMock()
                .mockRejectedValueOnce(calendarDown())
                .mockResolvedValueOnce({ updated: 2, fields: 2 })
                .mockRejectedValue(calendarDown()),
        );

        await world.edit();
        await world.runDue();
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(START));

        advance(PLAN_MIRROR_CALENDAR_DELAY_MS);
        await world.runDue();
        expect(world.redis.store.has(SINCE_KEY)).toBe(false);
        expect(world.jobs.size).toBe(0);

        advance(7 * HOUR);
        await world.edit();
        await world.runDue();
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(Date.now()));
        expect([...world.jobs.values()]).toEqual([
            expect.objectContaining({ delay: PLAN_MIRROR_CALENDAR_DELAY_MS }),
        ]);
        expect(telegramAlerts(warn)).toEqual([]);
    });

    it('сбой Redis на моменте первого отказа — задача отложена на 15 минут, не падает, без тревоги (warn в журнал)', async () => {
        spyLog();
        const warn = spyWarn();
        const world = mirrorWorld(
            mirrorMock().mockRejectedValue(calendarDown()),
        );
        world.redis.client.set.mockRejectedValue(new Error('Redis недоступен'));

        await world.edit();
        await expect(world.runDue()).resolves.toBeUndefined();

        expect([...world.jobs.values()]).toEqual([
            expect.objectContaining({ delay: PLAN_MIRROR_CALENDAR_DELAY_MS }),
        ]);
        expect(telegramAlerts(warn)).toEqual([]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'момент первого отказа календаря зеркала не прочитан',
            ),
        );
    });

    it('сбой Redis, когда окно пора закрыть (6 часов прошло), — без тревоги, окно не закрыто, задача отложена, не падает', async () => {
        spyLog();
        const warn = spyWarn();
        const world = mirrorWorld(
            mirrorMock().mockRejectedValue(calendarDown()),
        );
        world.redis.store.set(SINCE_KEY, iso(START - 7 * HOUR));
        world.redis.client.eval.mockRejectedValue(
            new Error('Redis недоступен'),
        );

        await world.edit();
        await expect(world.runDue()).resolves.toBeUndefined();

        expect([...world.jobs.values()]).toEqual([
            expect.objectContaining({ delay: PLAN_MIRROR_CALENDAR_DELAY_MS }),
        ]);
        expect(telegramAlerts(warn)).toEqual([]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('окно не закрыто, тревога отложена'),
        );
        expect(world.redis.store.get(SINCE_KEY)).toBe(iso(START - 7 * HOUR));
    });
});
