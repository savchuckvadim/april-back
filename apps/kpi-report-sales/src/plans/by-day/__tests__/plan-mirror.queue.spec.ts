import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { BULL_MODULE_QUEUE_PROCESS } from '@nestjs/bull/dist/bull.constants';
import Bull from 'bull';
import type { Job } from 'bull';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import { PlanMirrorScheduler } from '../cron/plan-mirror.scheduler';
import {
    PLAN_MIRROR_PROCESS_CONCURRENCY,
    PlanMirrorProcessor,
} from '../queue/plan-mirror.processor';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import { PlanMirrorBusyError } from '../services/plan-mirror.service';
import { PlanCalendarUnavailableError } from '../services/plan-work-calendar.service';
import {
    PLAN_MIRROR_BUSY_DELAY_MS,
    PLAN_MIRROR_CALENDAR_DELAY_MS,
    PLAN_MIRROR_JOB_OPTIONS,
} from '../constants/plan-days.const';
import type { PlanMirrorJob } from '../constants/plan-mirror.const';

const DOMAIN = 'alfacentr.bitrix24.ru';
const OTHER = 'gsirk.bitrix24.ru';

/** Redis в памяти: get / incr / expire. */
function memoryRedis() {
    const store = new Map<string, string>();
    const client = {
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        incr: jest.fn((key: string) => {
            const next = Number(store.get(key) ?? 0) + 1;
            store.set(key, String(next));
            return Promise.resolve(next);
        }),
        expire: jest.fn().mockResolvedValue(1),
    };
    return { client, service: { getClient: () => client } };
}

function makeQueue() {
    const dispatcher = {
        dispatch: jest
            .fn<
                Promise<unknown>,
                [string, string, PlanMirrorJob, string, Record<string, unknown>]
            >()
            .mockResolvedValue({}),
    };
    const redis = memoryRedis();
    const queue = new PlanMirrorQueue(
        dispatcher as never,
        redis.service as never,
    );
    return { queue, dispatcher, redis };
}

describe('PlanMirrorQueue — постановка', () => {
    it('jobId — портал и круг: в одном круге та же задача; воркер открыл круг — новая задача', async () => {
        const { queue, dispatcher } = makeQueue();

        await queue.enqueue(DOMAIN, 'edit');
        await queue.enqueue(DOMAIN, 'targets');
        await queue.beginRound(DOMAIN);
        await queue.enqueue(DOMAIN, 'edit');

        const jobIds = dispatcher.dispatch.mock.calls.map(call => call[3]);
        expect(jobIds).toEqual([
            `kpi-plan-mirror:${DOMAIN}:0`,
            `kpi-plan-mirror:${DOMAIN}:0`,
            `kpi-plan-mirror:${DOMAIN}:1`,
        ]);
        expect(dispatcher.dispatch.mock.calls[0][2]).toEqual({
            domain: DOMAIN,
            kind: 'edit',
        });
        expect(dispatcher.dispatch.mock.calls[0][4]).toEqual(
            PLAN_MIRROR_JOB_OPTIONS,
        );
    });

    it('отложенная задача — с задержкой; сбой постановки — false, без исключения', async () => {
        const { queue, dispatcher } = makeQueue();

        await queue.enqueue(DOMAIN, 'nightly', { delayMs: 30_000 });
        expect(dispatcher.dispatch.mock.calls[0][4]).toEqual({
            ...PLAN_MIRROR_JOB_OPTIONS,
            delay: 30_000,
        });

        dispatcher.dispatch.mockRejectedValueOnce(new Error('redis down'));
        await expect(queue.enqueue(DOMAIN, 'edit')).resolves.toBe(false);
    });

    it('jobId и круг — от нормализованного домена; момент начала ожидания календаря — в данных задачи', async () => {
        const { queue, dispatcher, redis } = makeQueue();

        await queue.beginRound(' AlfaCentr.Bitrix24.RU ');
        await queue.enqueue('AlfaCentr.bitrix24.ru', 'edit', {
            delayMs: 1000,
            calendarSince: '2026-12-15T00:00:00.000Z',
        });

        expect(redis.client.incr).toHaveBeenCalledWith(
            `kpi-plans:mirror-round:${DOMAIN}`,
        );
        expect(dispatcher.dispatch.mock.calls[0][3]).toBe(
            `kpi-plan-mirror:${DOMAIN}:1`,
        );
        expect(dispatcher.dispatch.mock.calls[0][2]).toEqual({
            domain: 'AlfaCentr.bitrix24.ru',
            kind: 'edit',
            calendarSince: '2026-12-15T00:00:00.000Z',
        });
    });
});

describe('PlanMirrorScheduler — ночное зеркало', () => {
    it('каждую ночь — задача каждому порталу с включёнными планами, без отметок месяца', async () => {
        const settings = {
            enabledDomains: jest.fn().mockResolvedValue([DOMAIN, OTHER]),
        };
        const queue = {
            enqueue: jest
                .fn()
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false),
        };
        const scheduler = new PlanMirrorScheduler(
            settings as never,
            queue as never,
        );

        await expect(scheduler.dispatchAll()).resolves.toEqual([DOMAIN]);
        expect(queue.enqueue).toHaveBeenCalledWith(DOMAIN, 'nightly');
        expect(queue.enqueue).toHaveBeenCalledWith(OTHER, 'nightly');
    });
});

describe('PlanMirrorProcessor — воркер зеркала', () => {
    function makeProcessor(options: { enabled?: boolean; error?: Error } = {}) {
        const mirrors = {
            mirror: options.error
                ? jest.fn().mockRejectedValue(options.error)
                : jest.fn().mockResolvedValue({ updated: 3, fields: 4 }),
        };
        const settings = {
            enabled: jest.fn().mockResolvedValue(options.enabled ?? true),
        };
        const queue = {
            beginRound: jest.fn().mockResolvedValue(undefined),
            enqueue: jest.fn().mockResolvedValue(true),
        };
        const processor = new PlanMirrorProcessor(
            mirrors as never,
            settings as never,
            queue as never,
        );
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        return { processor, mirrors, queue, warn };
    }

    const job = (
        attemptsMade = 0,
        calendarSince?: string,
    ): Job<PlanMirrorJob> =>
        ({
            data: calendarSince
                ? { domain: DOMAIN, kind: 'nightly', calendarSince }
                : { domain: DOMAIN, kind: 'nightly' },
            opts: { attempts: 5 },
            attemptsMade,
        }) as unknown as Job<PlanMirrorJob>;
    const hoursAgo = (hours: number): string =>
        new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    afterEach(() => jest.restoreAllMocks());

    it('настройку выключили, пока задача ждала, — ничего не пишет', async () => {
        const mocks = makeProcessor({ enabled: false });

        await mocks.processor.handle(job());

        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
        expect(mocks.queue.beginRound).not.toHaveBeenCalled();
    });

    it('запись: сначала новый круг задач портала, затем зеркало', async () => {
        const mocks = makeProcessor();

        await mocks.processor.handle(job());

        expect(mocks.queue.beginRound).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.mirrors.mirror).toHaveBeenCalledWith(DOMAIN);
    });

    it('замок занят — задача отложена новой задачей: без исключения (попытка не тратится), без тревоги', async () => {
        const mocks = makeProcessor({
            error: new PlanMirrorBusyError(DOMAIN),
        });

        await expect(mocks.processor.handle(job(4))).resolves.toBeUndefined();

        expect(mocks.queue.enqueue).toHaveBeenCalledWith(DOMAIN, 'nightly', {
            delayMs: PLAN_MIRROR_BUSY_DELAY_MS,
        });
        expect(mocks.warn).not.toHaveBeenCalled();
    });

    it('сбой: не последняя попытка — только повтор; последняя — тревога «поля не обновлены, повторится ночью, mirror/run»', async () => {
        const early = makeProcessor({ error: new Error('Битрикс недоступен') });
        await expect(early.processor.handle(job(0))).rejects.toThrow();
        expect(early.warn).not.toHaveBeenCalled();
        jest.restoreAllMocks();

        const last = makeProcessor({ error: new Error('Битрикс недоступен') });
        await expect(last.processor.handle(job(4))).rejects.toThrow();
        expect(last.warn).toHaveBeenCalledTimes(1);
        const [text, meta] = last.warn.mock.calls[0] as [string, unknown];
        expect(text).toContain('поля планов пользователя не обновлены');
        expect(text).toContain('повторится ночью');
        expect(text).toContain('kpi-report/plans/mirror/run');
        expect(text).not.toMatch(/сверить|import-legacy/);
        expect(meta).toEqual({ telegram: true, domain: DOMAIN });
        expect(last.queue.enqueue).not.toHaveBeenCalled();
    });

    it('календарь РФ запасной или график портала временно не читается — отложено на 15 минут без счёта попыток и без тревоги, момент первого отказа сохраняется', async () => {
        const mocks = makeProcessor({
            error: new PlanCalendarUnavailableError('календарь РФ 2026'),
        });

        await expect(mocks.processor.handle(job(4))).resolves.toBeUndefined();
        const [, , options] = mocks.queue.enqueue.mock.calls[0] as [
            string,
            string,
            { delayMs: number; calendarSince: string },
        ];
        expect(options.delayMs).toBe(PLAN_MIRROR_CALENDAR_DELAY_MS);
        expect(Date.now() - Date.parse(options.calendarSince)).toBeLessThan(
            60_000,
        );
        expect(mocks.warn).not.toHaveBeenCalled();
        jest.restoreAllMocks();

        const again = makeProcessor({
            error: new PlanCalendarUnavailableError('календарь РФ 2026'),
        });
        const since = hoursAgo(5);
        await again.processor.handle(job(0, since));
        expect(again.queue.enqueue).toHaveBeenCalledWith(DOMAIN, 'nightly', {
            delayMs: PLAN_MIRROR_CALENDAR_DELAY_MS,
            calendarSince: since,
        });
    });

    it('календарь не появился за 6 часов — одна тревога, задача больше не откладывается (догонит ночное зеркало)', async () => {
        const mocks = makeProcessor({
            error: new PlanCalendarUnavailableError('календарь РФ 2026'),
        });

        await expect(
            mocks.processor.handle(job(0, hoursAgo(6.5))),
        ).resolves.toBeUndefined();

        expect(mocks.queue.enqueue).not.toHaveBeenCalled();
        expect(mocks.warn).toHaveBeenCalledTimes(1);
        const [text, meta] = mocks.warn.mock.calls[0] as [string, unknown];
        expect(text).toContain('поля планов пользователя не обновлены');
        expect(text).toContain('календарь РФ 2026');
        expect(text).toContain('kpi-report/plans/mirror/run');
        expect(meta).toEqual({ telegram: true, domain: DOMAIN });
    });

    it('замок занят во время ожидания календаря — откладывание на 30 секунд сохраняет момент первого отказа', async () => {
        const mocks = makeProcessor({ error: new PlanMirrorBusyError(DOMAIN) });
        const since = hoursAgo(1);

        await mocks.processor.handle(job(0, since));

        expect(mocks.queue.enqueue).toHaveBeenCalledWith(DOMAIN, 'nightly', {
            delayMs: PLAN_MIRROR_BUSY_DELAY_MS,
            calendarSince: since,
        });
    });
});

/** Внутренности Bull 4.16.5, на которые опирается параллельность 0. */
interface BullQueueInternals {
    run(concurrency: number, handlerName: string): Promise<unknown>;
    setHandler(name: string, handler: (job: unknown) => unknown): void;
}

describe('обработчик зеркала без своего цикла Bull (параллельность 0)', () => {
    const proto = (Bull as unknown as { prototype: BullQueueInternals })
        .prototype;
    const flush = (): Promise<void> =>
        new Promise(resolve => setImmediate(resolve));
    const stubQueue = () => ({
        isReady: () => Promise.resolve(),
        moveUnlockedJobsToWait: () => Promise.resolve(),
        bclient: { status: 'ready' },
        processJobs: jest.fn(),
        startMoveUnlockedJobsToWait: jest.fn(),
        handlers: {} as Record<string, unknown>,
        setWorkerName: jest.fn(),
    });

    it('@Process: имя задачи зеркала и параллельность 0', () => {
        expect(PLAN_MIRROR_PROCESS_CONCURRENCY).toBe(0);
        expect(
            Reflect.getMetadata(
                BULL_MODULE_QUEUE_PROCESS,
                Object.getOwnPropertyDescriptor(
                    PlanMirrorProcessor.prototype,
                    'handle',
                )?.value as object,
            ),
        ).toEqual({ name: JobNames.SALES_KPI_PLAN_MIRROR, concurrency: 0 });
    });

    it('Bull 4.16.5: run(0) не заводит цикла выборки, run(1) — заводит один; обработчик регистрируется по имени задачи (его вызывает любой цикл очереди)', async () => {
        const bullPackage = JSON.parse(
            readFileSync(require.resolve('bull/package.json'), 'utf8'),
        ) as { version: string };
        expect(bullPackage.version).toBe('4.16.5');
        const queue = stubQueue();

        await proto.run.call(queue, 0, JobNames.SALES_KPI_PLAN_MIRROR);
        expect(queue.processJobs).not.toHaveBeenCalled();

        void proto.run.call(queue, 1, JobNames.SALES_KPI_REPORT_GENERATE);
        await flush();
        expect(queue.processJobs).toHaveBeenCalledTimes(1);

        const handle = jest.fn(() => Promise.resolve());
        proto.setHandler.call(queue, JobNames.SALES_KPI_PLAN_MIRROR, handle);
        expect(typeof queue.handlers[JobNames.SALES_KPI_PLAN_MIRROR]).toBe(
            'function',
        );
    });
});
