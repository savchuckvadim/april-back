import { Logger } from '@nestjs/common';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { ReportJobScheduler, ReportResultCacheService } from '../../report';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KpiDigestController } from '../controllers/digest.controller';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import { KpiDigestQueueProcessor } from '../queue/digest.processor';
import { listElement } from './digest-list-fields.fixture';
import {
    createDigestMocks,
    DIGEST_DAY,
    digestFilters,
    mockVoxRows,
} from './digest-use-case.fixture';
import { notifierFor } from '../../report/__tests__/fixtures/report-waiters.fixture';

/**
 * «Пересчитать» дайджеста — как у отчёта (ReportJobScheduler,
 * ReportRecountMarkService, ReportRecountGuard): ждущая обычная задача
 * удаляется и ставится пересчёт; при идущей обычной — отметка «идёт
 * пересчёт» и своя задача `:force`; обычная задача, чей результат уже не
 * итоговый, не пишет ни частей, ни конверта, ни «готово» и
 * останавливается между этапами. Контроллер при «Пересчитать» сносит
 * прежний конверт.
 */

const DOMAIN = 'example.bitrix24.ru';
const USERS_KEY = '42';
const JOB_ID = `digest:v1:${DOMAIN}:${DIGEST_DAY}:${USERS_KEY}`;
const RESULT_KEY = `v1:result:${DIGEST_DAY}:${USERS_KEY}`;

afterEach(() => jest.restoreAllMocks());

/** Задача в очереди с этим jobId: состояние и удаление. */
const queuedJob = (state: string, recount = false) => ({
    data: { forceRefresh: recount },
    getState: jest.fn(() => Promise.resolve(state)),
    remove: jest.fn(() => Promise.resolve(undefined)),
});

describe('KpiDigestController: «Пересчитать»', () => {
    /** `existing` — задача с основным jobId, `force` — пересчёт `:force`. */
    const setup = (
        existing: ReturnType<typeof queuedJob> | null,
        marked = false,
        force: ReturnType<typeof queuedJob> | null = null,
    ) => {
        const queue = {
            dispatch: jest.fn<
                Promise<undefined>,
                [QueueNames, JobNames, KpiDigestJob, string, unknown]
            >(() => Promise.resolve(undefined)),
            getJob: jest.fn((_queue: QueueNames, id: string) =>
                Promise.resolve(id.endsWith(':force') ? force : existing),
            ),
        };
        const recounts = {
            isMarked: jest.fn(() => Promise.resolve(marked)),
            begin: jest.fn(() => Promise.resolve()),
            release: jest.fn(() => Promise.resolve()),
            generationOf: jest.fn(() => Promise.resolve(null)),
            releaseStale: jest.fn(() => Promise.resolve()),
        };
        const resultCache = {
            getEnvelope: jest.fn(() => Promise.resolve(null)),
            drop: jest.fn(() => Promise.resolve()),
        };
        const controller = new KpiDigestController(
            new ReportJobScheduler(queue as never, recounts as never),
            resultCache as never,
            {} as never,
            notifierFor({ sendToClient: jest.fn() }),
        );
        const request = (forceRefresh: boolean) =>
            controller.getDigest({
                domain: DOMAIN,
                filters: digestFilters([USERS_KEY]),
                forceRefresh,
            } as never);
        return { queue, recounts, resultCache, request };
    };

    it('ждущая обычная задача удаляется, пересчёт — тем же jobId; прежний конверт снесён', async () => {
        const waiting = queuedJob('waiting');
        const { queue, resultCache, request } = setup(waiting);

        await expect(request(true)).resolves.toMatchObject({
            status: 'queued',
        });

        expect(resultCache.drop).toHaveBeenCalledWith(
            'kpi-digest',
            DOMAIN,
            RESULT_KEY,
        );
        expect(resultCache.getEnvelope).not.toHaveBeenCalled();
        expect(waiting.remove).toHaveBeenCalled();
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
        const [queueName, name, data, jobId] = queue.dispatch.mock.calls[0];
        expect([queueName, name, jobId]).toEqual([
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_DIGEST_GENERATE,
            JOB_ID,
        ]);
        expect(data.forceRefresh).toBe(true);
    });

    it('обычная задача уже идёт — отметка «идёт пересчёт» и своя задача :force', async () => {
        const { queue, recounts, request } = setup(queuedJob('active'));

        await request(true);

        expect(recounts.begin).toHaveBeenCalledWith(
            { app: 'kpi-digest', domain: DOMAIN, resultKey: RESULT_KEY },
            `${JOB_ID}:force`,
            expect.any(Date),
        );
        expect(queue.dispatch.mock.calls[0][3]).toBe(`${JOB_ID}:force`);
    });

    it('пока идёт пересчёт, обычная задача не ставится', async () => {
        const { queue, request } = setup(null, true, queuedJob('active', true));

        await expect(request(false)).resolves.toMatchObject({
            status: 'queued',
        });
        expect(queue.dispatch).not.toHaveBeenCalled();
    });
});

describe('KpiDigestQueueProcessor: обычная задача при «Пересчитать»', () => {
    /** Воркер на моках: кэш в памяти, телефония и события дня из «Битрикса». */
    const setup = (supersedes: () => boolean) => {
        mockVoxRows([]);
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
            set: jest.fn<Promise<void>, [{ key: string }]>(() =>
                Promise.resolve(),
            ),
            getMany: jest.fn((refs: unknown[]) =>
                Promise.resolve(refs.map(() => null)),
            ),
            setMany: jest.fn(() => Promise.resolve()),
            delete: jest.fn(() => Promise.resolve(true)),
        };
        const recounts = {
            renew: jest.fn(() => Promise.resolve()),
            release: jest.fn(() => Promise.resolve()),
            supersedes: jest.fn(() => Promise.resolve(supersedes())),
        };
        const ws = { sendToClient: jest.fn() };
        const processor = new KpiDigestQueueProcessor(
            notifierFor(ws),
            mocks.pbx as never,
            new ReportResultCacheService(appCache as never),
            new DigestPartitionCacheService(appCache as never),
            undefined as never,
            undefined as never,
            undefined as never,
            recounts as never,
            { intervalOfDomain: jest.fn(() => Promise.resolve(0)) } as never,
            undefined as never,
        );
        const job = (forceRefresh: boolean) =>
            ({
                id: forceRefresh ? `${JOB_ID}:force` : JOB_ID,
                data: {
                    domain: DOMAIN,
                    filters: digestFilters([USERS_KEY]),
                    socketId: 'socket-1',
                    requestKey: `day|${DIGEST_DAY}|${DIGEST_DAY}|42`,
                    resultKey: RESULT_KEY,
                    forceRefresh,
                },
                attemptsMade: 0,
                opts: { attempts: 2 },
                processedOn: Date.now(),
            }) as never;
        return {
            processor,
            appCache,
            recounts,
            ws,
            job,
            api: mocks.api,
            pbx: mocks.pbx,
        };
    };

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });

    it('пересчёт уже новее — ни частей, ни конверта, ни «готово»; задача не падает', async () => {
        const { processor, appCache, ws, job } = setup(() => true);

        await expect(
            processor.handleDigest(job(false)),
        ).resolves.toBeUndefined();

        expect(appCache.set).not.toHaveBeenCalled();
        expect(appCache.setMany).not.toHaveBeenCalled();
        expect(ws.sendToClient).not.toHaveBeenCalled();
    });

    it('«Пересчитать» нажато после старта обычной: она дописывает только уже собранное и останавливается между этапами', async () => {
        let calls = 0;
        // Первая запись (события дня) — до нажатия, дальше пересчёт новее.
        const { processor, appCache, ws, job, api } = setup(() => ++calls > 1);

        await processor.handleDigest(job(false));

        expect(appCache.set.mock.calls.map(call => call[0].key)).toEqual([
            `v1:day:${DIGEST_DAY}`,
        ]);
        // Остановилась после событий и плана — дальше Битрикс не читала.
        expect(api.call).toHaveBeenCalledTimes(2);
        expect(ws.sendToClient).not.toHaveBeenCalled();
    });

    it('сама задача пересчёта: продлевает свою отметку, пишет, шлёт «готово», снимает отметку', async () => {
        const { processor, appCache, recounts, ws, job } = setup(() => true);

        await processor.handleDigest(job(true));

        const at = { app: 'kpi-digest', domain: DOMAIN, resultKey: RESULT_KEY };
        expect(recounts.renew).toHaveBeenCalledWith(at, `${JOB_ID}:force`);
        expect(recounts.release).toHaveBeenCalledWith(at, `${JOB_ID}:force`);
        expect(recounts.supersedes).not.toHaveBeenCalled();
        expect(appCache.set).toHaveBeenCalled();
        expect(ws.sendToClient).toHaveBeenCalledWith('socket-1', {
            event: 'kpi-report:digest:done',
            data: expect.objectContaining({
                requestKey: `day|${DIGEST_DAY}|${DIGEST_DAY}|42`,
            }) as unknown,
        });
    });

    it('обычная задача упала, а пересчёт уже новее — без ретрая, error-конверта и «ошибки»', async () => {
        const { processor, appCache, ws, job, pbx } = setup(() => true);
        pbx.init.mockRejectedValueOnce(new Error('Битрикс недоступен'));

        await expect(
            processor.handleDigest(job(false)),
        ).resolves.toBeUndefined();

        expect(appCache.set).not.toHaveBeenCalled();
        expect(ws.sendToClient).not.toHaveBeenCalled();
    });

    it('обычная задача упала, пересчёта нет — ошибка наружу (ретрай Bull)', async () => {
        const { processor, job, pbx } = setup(() => false);
        pbx.init.mockRejectedValueOnce(new Error('Битрикс недоступен'));
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );

        await expect(processor.handleDigest(job(false))).rejects.toThrow(
            'Битрикс недоступен',
        );
    });
});
