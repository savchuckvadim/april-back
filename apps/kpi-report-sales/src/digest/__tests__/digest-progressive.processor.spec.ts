import { Logger } from '@nestjs/common';
import { ReportResultCacheService } from '../../report';
import { KPI_METRIC } from '../../shared/metrics';
import {
    breakMetric,
    metricRows,
    resetMetrics,
} from '../../shared/metrics/__tests__/metric-rows.fixture';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import { KpiDigestQueueProcessor } from '../queue/digest.processor';
import { DigestOverdueTasksLoader } from '../use-cases/digest-overdue-tasks.loader';
import { listElement } from './digest-list-fields.fixture';
import {
    createDigestMocks,
    DIGEST_DAY,
    digestFilters,
    mockVoxRows,
} from './digest-use-case.fixture';
import {
    MemoryReportWaiters,
    notifierFor,
} from '../../report/__tests__/fixtures/report-waiters.fixture';

// Окно «следующая часть успела» — 0: части, которые ждут таймера, «не
// успевают», мгновенные (моки) — успевают.
jest.mock('../constants/digest-progressive.const', () => ({
    ...jest.requireActual<
        typeof import('../constants/digest-progressive.const')
    >('../constants/digest-progressive.const'),
    KPI_DIGEST_PARTIAL_GRACE_MS: 0,
}));

/**
 * Воркер дайджеста по частям на настоящем use-case'е (Битрикс и кэш —
 * моки): задачи (часть B) считаются долго — после основы уходит
 * промежуточный ответ (конверт `partial` + WS `partial`), потом итог (`ready`
 * + `done`); без `progressive` — как раньше; «Пересчитать» во время частей —
 * устаревшая обычная задача не пишет промежуточный конверт поверх и ничего
 * не шлёт; сама задача пересчёта — пишет.
 */

const DOMAIN = 'example.bitrix24.ru';
const USERS_KEY = '42';
const JOB_ID = `digest:v1:${DOMAIN}:${DIGEST_DAY}:${USERS_KEY}`;
const RESULT_KEY = `v1:result:${DIGEST_DAY}:${USERS_KEY}`;
const REQUEST_KEY = `day|${DIGEST_DAY}|${DIGEST_DAY}|42`;

const delay = (ms: number) =>
    new Promise<void>(resolve => setTimeout(resolve, ms));

interface AppCacheWrite {
    key: string;
    group?: string;
    data?: { status?: string };
}

afterEach(() => jest.restoreAllMocks());

function setup(options: { recountClickedOnTasks?: boolean } = {}) {
    mockVoxRows([]);
    const state = { recount: false };
    // Часть B не успевает за окно: «просрочено сейчас» (последнее в ней)
    // считается долго; у прошедшего дня оно и так null. «Пересчитать» можно
    // «нажать», пока оно считается.
    jest.spyOn(
        DigestOverdueTasksLoader.prototype,
        'loadForDay',
    ).mockImplementation(async () => {
        if (options.recountClickedOnTasks) state.recount = true;
        await delay(15);
        return null;
    });
    const mocks = createDigestMocks({
        dayRows: [
            listElement({
                id: 1,
                userId: 42,
                type: 21,
                action: 13,
                eventDate: '14.10.2026 10:00:00',
            }),
        ],
    });
    const appCache = {
        get: jest.fn(() => Promise.resolve(null)),
        set: jest.fn<Promise<void>, [AppCacheWrite]>(() => Promise.resolve()),
        getMany: jest.fn((refs: unknown[]) =>
            Promise.resolve(refs.map(() => null)),
        ),
        setMany: jest.fn(() => Promise.resolve()),
        delete: jest.fn(() => Promise.resolve(true)),
    };
    const recounts = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        supersedes: jest.fn(() => Promise.resolve(state.recount)),
    };
    const ws = { sendToClient: jest.fn() };
    const waiters = new MemoryReportWaiters();
    const processor = new KpiDigestQueueProcessor(
        notifierFor(ws, waiters),
        mocks.pbx as never,
        new ReportResultCacheService(appCache as never),
        new DigestPartitionCacheService(appCache as never),
        undefined as never,
        undefined as never,
        undefined as never,
        recounts as never,
        { intervalOfDomain: jest.fn(() => Promise.resolve(0)) } as never,
        // Хранилище задач (задача 5) нет — задачи только из Битрикса.
        undefined as never,
    );
    const job = (extra: Partial<KpiDigestJob> = {}) =>
        ({
            id: extra.forceRefresh ? `${JOB_ID}:force` : JOB_ID,
            data: {
                domain: DOMAIN,
                filters: digestFilters([USERS_KEY]),
                socketId: 'socket-1',
                requestKey: REQUEST_KEY,
                resultKey: RESULT_KEY,
                forceRefresh: false,
                ...extra,
            },
            attemptsMade: 0,
            opts: { attempts: 2 },
            processedOn: Date.now(),
        }) as never;
    /** Записи конвертов результата (не частей дня): статус по порядку. */
    const envelopes = () =>
        appCache.set.mock.calls
            .map(([write]) => write)
            .filter(write => write.key === RESULT_KEY)
            .map(write => write.data?.status);
    const events = () =>
        (ws.sendToClient.mock.calls as [string, { event: string }][]).map(
            ([socket, message]) => `${socket} ${message.event}`,
        );
    return { processor, job, ws, envelopes, events, state, waiters };
}

describe('KpiDigestQueueProcessor: дайджест по частям', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    it('progressive: после основы — конверт partial и WS partial; итог — ready и done', async () => {
        const { processor, job, ws, envelopes, events } = setup();

        await processor.handleDigest(job({ progressive: true }));

        expect(envelopes()).toEqual(['partial', 'ready']);
        expect(events()).toEqual([
            'socket-1 kpi-report:digest:partial',
            'socket-1 kpi-report:digest:done',
        ]);
        const [[, partial]] = ws.sendToClient.mock.calls as [
            string,
            {
                data: {
                    requestKey: string;
                    status: string;
                    data: {
                        sections: unknown;
                        summary: { usersCount: number | null };
                    };
                };
            },
        ][];
        expect(partial.data.requestKey).toBe(REQUEST_KEY);
        expect(partial.data.status).toBe('partial');
        expect(partial.data.data.sections).toEqual({
            tasks: 'pending',
            presentations: 'pending',
        });
        expect(partial.data.data.summary.usersCount).toBeNull();
    });

    it('«готово» всем вкладкам: partial и done — всем сокетам, ждущим ключ; после итога набор пуст', async () => {
        const { processor, job, events, waiters } = setup();
        const at = { app: 'kpi-digest', domain: DOMAIN, resultKey: RESULT_KEY };
        await waiters.add(at, 'socket-1');
        await waiters.add(at, 'socket-2');

        await processor.handleDigest(job({ progressive: true }));

        expect(events()).toEqual([
            'socket-1 kpi-report:digest:partial',
            'socket-2 kpi-report:digest:partial',
            'socket-1 kpi-report:digest:done',
            'socket-2 kpi-report:digest:done',
        ]);
        expect([...waiters.of(at)]).toEqual([]);
    });

    it('без progressive (старый фронт) — ни конверта partial, ни WS partial: только итог', async () => {
        const { processor, job, envelopes, events } = setup();

        await processor.handleDigest(job());

        expect(envelopes()).toEqual(['ready']);
        expect(events()).toEqual(['socket-1 kpi-report:digest:done']);
    });

    it('«Пересчитать» нажато во время задач: устаревшая обычная задача не пишет partial поверх свежего и ничего не шлёт', async () => {
        const { processor, job, envelopes, events } = setup({
            recountClickedOnTasks: true,
        });

        await expect(
            processor.handleDigest(job({ progressive: true })),
        ).resolves.toBeUndefined();

        expect(envelopes()).toEqual([]);
        expect(events()).toEqual([]);
    });

    it('сама задача пересчёта (progressive) — пишет partial и итог, шлёт partial и done', async () => {
        const { processor, job, envelopes, events, state } = setup();
        // Отметка «идёт пересчёт» стоит, но свою задачу пересчёта она не держит.
        state.recount = true;

        await processor.handleDigest(
            job({ progressive: true, forceRefresh: true }),
        );

        expect(envelopes()).toEqual(['partial', 'ready']);
        expect(events()).toEqual([
            'socket-1 kpi-report:digest:partial',
            'socket-1 kpi-report:digest:done',
        ]);
    });
});

describe('KpiDigestQueueProcessor: метрики', () => {
    beforeEach(() => {
        resetMetrics();
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    it('открыл человек: расчёт, первые цифры и части с источником', async () => {
        const { processor, job } = setup();

        await processor.handleDigest(job({ progressive: true }));

        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([
            { job: 'digest', source: 'bitrix', domain: DOMAIN, value: 1 },
        ]);
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'digest', outcome: 'ok', domain: DOMAIN, value: 1 },
        ]);
        expect(
            await metricRows(KPI_METRIC.digestSectionSeconds, 'count'),
        ).toEqual(
            expect.arrayContaining([
                { section: 'records', source: 'bitrix', value: 1 },
                { section: 'calls', source: 'bitrix', value: 1 },
            ]),
        );
    });

    it('автообновление: только счётчик расчётов', async () => {
        const { processor, job } = setup();

        await processor.handleDigest(job({ autoRefresh: true }));

        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'digest_auto', outcome: 'ok', domain: DOMAIN, value: 1 },
        ]);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([]);
        expect(
            await metricRows(KPI_METRIC.digestSectionSeconds, 'count'),
        ).toEqual([]);
    });

    it('остановлена «Пересчитать» — superseded, а не сбой', async () => {
        const { processor, job } = setup({ recountClickedOnTasks: true });

        await processor.handleDigest(job({ progressive: true }));

        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            {
                job: 'digest',
                outcome: 'superseded',
                domain: DOMAIN,
                value: 1,
            },
        ]);
    });

    it('сбой метрик дайджест не роняет', async () => {
        breakMetric(KPI_METRIC.jobsTotal);
        breakMetric(KPI_METRIC.jobSeconds);
        breakMetric(KPI_METRIC.digestSectionSeconds);
        const { processor, job, events } = setup();

        await processor.handleDigest(job());

        expect(events()).toEqual(['socket-1 kpi-report:digest:done']);
    });
});
