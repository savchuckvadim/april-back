import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import {
    REPORT_RECOUNT_RELEASE_STALE_SCRIPT,
    ReportRecountMarkService,
} from '../cache/report-recount-mark.service';
import {
    REPORT_JOB_OPTIONS,
    ReportJobScheduler,
    type ReportJobRequest,
} from '../services/report-job.scheduler';

const JOB_ID = 'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:ds';
const AT = {
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:2026-07-01_2026-07-30:1:ds',
};

const request = (
    forceRefresh: boolean,
    dayStore = true,
): ReportJobRequest<{ n: number }> => ({
    name: JobNames.SALES_KPI_REPORT_GENERATE,
    ...AT,
    jobId: JOB_ID,
    data: { n: 1 },
    forceRefresh,
    recountGuard: dayStore,
});

/** Задача в очереди с этим jobId: состояние, данные и удаление. */
const queuedJob = (
    state: string,
    options: { recount?: boolean; removeError?: Error } = {},
) => ({
    data: { forceRefresh: options.recount === true },
    getState: jest.fn(() => Promise.resolve(state)),
    remove: jest.fn(() =>
        options.removeError
            ? Promise.reject(options.removeError)
            : Promise.resolve(undefined),
    ),
});

type QueuedJob = ReturnType<typeof queuedJob>;

/**
 * Очередь: `existing` — задача с основным jobId, `force` — задача
 * пересчёта `:force`; `marked` — отметка «идёт пересчёт».
 */
const setup = (
    existing: QueuedJob | null = null,
    marked = false,
    force: QueuedJob | null = null,
) => {
    const queue = {
        dispatch: jest.fn<
            Promise<undefined>,
            [QueueNames, JobNames, unknown, string, unknown]
        >(() => Promise.resolve(undefined)),
        getJob: jest.fn<Promise<QueuedJob | null>, [QueueNames, string]>(
            (_queue, id) =>
                Promise.resolve(id.endsWith(':force') ? force : existing),
        ),
    };
    const recounts = {
        isMarked: jest.fn(() => Promise.resolve(marked)),
        begin: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        generationOf: jest.fn(() => Promise.resolve('G1')),
        releaseStale: jest.fn(() => Promise.resolve()),
    };
    const scheduler = new ReportJobScheduler(queue as never, recounts as never);
    const jobIds = (): string[] => queue.dispatch.mock.calls.map(c => c[3]);
    return { scheduler, queue, recounts, jobIds };
};

describe('ReportJobScheduler: режим хранилища не on — как на проде', () => {
    it.each([null, 'waiting', 'active'])(
        '«Пересчитать» при задаче %s — тот же jobId, ничего не удаляется, отметок нет',
        async state => {
            const existing = state ? queuedJob(state) : null;
            const { scheduler, queue, recounts, jobIds } = setup(existing);
            await scheduler.schedule(request(true, false));
            await scheduler.schedule(request(false, false));
            expect(jobIds()).toEqual([JOB_ID, JOB_ID]);
            expect(queue.getJob).not.toHaveBeenCalled();
            if (existing) expect(existing.remove).not.toHaveBeenCalled();
            expect(recounts.isMarked).not.toHaveBeenCalled();
            expect(recounts.begin).not.toHaveBeenCalled();
        },
    );
});

describe('ReportJobScheduler: режим on — «Пересчитать» без двойного расчёта', () => {
    it('обычная задача — по jobId с опциями ретраев', async () => {
        const { scheduler, queue } = setup();
        await scheduler.schedule(request(false));
        expect(queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            { n: 1 },
            JOB_ID,
            REPORT_JOB_OPTIONS,
        );
    });

    it('идёт пересчёт по ключу — опрос обычную задачу не ставит', async () => {
        const { scheduler, queue, recounts } = setup(
            null,
            true,
            queuedJob('active', { recount: true }),
        );
        await scheduler.schedule(request(false));
        expect(recounts.isMarked).toHaveBeenCalledWith(AT);
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(recounts.release).not.toHaveBeenCalled();
        expect(recounts.releaseStale).not.toHaveBeenCalled();
    });

    it('«Пересчитать» без задачи в очереди — тот же jobId, без отметки', async () => {
        const { scheduler, recounts, jobIds } = setup();
        await scheduler.schedule(request(true));
        expect(jobIds()).toEqual([JOB_ID]);
        expect(recounts.begin).not.toHaveBeenCalled();
    });

    it.each(['waiting', 'delayed'])(
        '«Пересчитать» при ждущей (%s) обычной — она удаляется, пересчёт тем же jobId: один расчёт',
        async state => {
            const existing = queuedJob(state);
            const { scheduler, recounts, jobIds } = setup(existing);
            await scheduler.schedule(request(true));
            expect(existing.remove).toHaveBeenCalled();
            expect(jobIds()).toEqual([JOB_ID]);
            expect(recounts.begin).not.toHaveBeenCalled();
        },
    );

    it('«Пересчитать» при выполняющейся обычной — своя задача :force, отметка с её id и поколение', async () => {
        const existing = queuedJob('active');
        const { scheduler, recounts, jobIds } = setup(existing);
        await scheduler.schedule(request(true));
        expect(existing.remove).not.toHaveBeenCalled();
        expect(recounts.begin).toHaveBeenCalledWith(
            AT,
            `${JOB_ID}:force`,
            expect.any(Date),
        );
        expect(jobIds()).toEqual([`${JOB_ID}:force`]);
    });

    it('выполняется сам пересчёт — второй :force не ставится', async () => {
        const { scheduler, queue, recounts } = setup(
            queuedJob('active', { recount: true }),
        );
        await scheduler.schedule(request(true));
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(recounts.begin).not.toHaveBeenCalled();
    });

    it('постановка :force упала — отметка снимается (своя), ошибка наружу', async () => {
        const { scheduler, queue, recounts } = setup(queuedJob('active'));
        queue.dispatch.mockRejectedValueOnce(new Error('Redis недоступен'));
        await expect(scheduler.schedule(request(true))).rejects.toThrow(
            'Redis недоступен',
        );
        expect(recounts.release).toHaveBeenCalledWith(AT, `${JOB_ID}:force`);
    });

    it('удаление не удалось, а задачи уже нет — jobId свободен', async () => {
        const existing = queuedJob('waiting', {
            removeError: new Error('Could not remove job'),
        });
        const { scheduler, queue, recounts, jobIds } = setup(existing);
        queue.getJob
            .mockResolvedValueOnce(existing)
            .mockResolvedValueOnce(null);
        await scheduler.schedule(request(true));
        expect(jobIds()).toEqual([JOB_ID]);
        expect(recounts.begin).not.toHaveBeenCalled();
    });

    it('удаление не удалось — задача взялась в работу: как выполняющаяся обычная', async () => {
        const waiting = queuedJob('waiting', {
            removeError: new Error('Could not remove job'),
        });
        const { scheduler, queue, recounts, jobIds } = setup(waiting);
        queue.getJob
            .mockResolvedValueOnce(waiting)
            .mockResolvedValueOnce(queuedJob('active'));
        await scheduler.schedule(request(true));
        expect(recounts.begin).toHaveBeenCalled();
        expect(jobIds()).toEqual([`${JOB_ID}:force`]);
    });

    it('удаление не удалось, задача ещё ждёт — ошибка как есть', async () => {
        const waiting = queuedJob('waiting', {
            removeError: new Error('Could not remove job'),
        });
        const { scheduler, queue } = setup(waiting);
        await expect(scheduler.schedule(request(true))).rejects.toThrow(
            'Could not remove job',
        );
        expect(queue.dispatch).not.toHaveBeenCalled();
    });
});

describe('ReportJobScheduler: повисшая отметка и второй пересчёт', () => {
    /** Задача дайджеста: тот же планировщик, защита пересчёта всегда. */
    const DIGEST_JOB_ID = 'digest:v1:example.bitrix24.ru:2026-12-18:42';
    const DIGEST_AT = {
        app: 'kpi-digest',
        domain: 'example.bitrix24.ru',
        resultKey: 'v1:result:2026-12-18:42',
    };
    const digestRequest = (
        forceRefresh: boolean,
    ): ReportJobRequest<{ n: number }> => ({
        name: JobNames.SALES_DIGEST_GENERATE,
        ...DIGEST_AT,
        jobId: DIGEST_JOB_ID,
        data: { n: 1 },
        forceRefresh,
        recountGuard: true,
    });

    it.each([
        ['отчёт', request(false), AT, JOB_ID],
        ['дайджест', digestRequest(false), DIGEST_AT, DIGEST_JOB_ID],
    ])(
        '%s: отметка есть, а задачи :force нет — отметка снята, обычная ставится',
        async (_title, job, at, jobId) => {
            const { scheduler, recounts, jobIds } = setup(null, true, null);
            await scheduler.schedule(job);
            expect(recounts.releaseStale).toHaveBeenCalledWith(
                at,
                `${jobId}:force`,
                'G1',
            );
            expect(jobIds()).toEqual([jobId]);
        },
    );

    it.each(['completed', 'failed'])(
        'задача :force уже %s — отметка повисла: снята, обычная ставится',
        async state => {
            const { scheduler, recounts, jobIds } = setup(
                null,
                true,
                queuedJob(state, { recount: true }),
            );
            await scheduler.schedule(request(false));
            expect(recounts.releaseStale).toHaveBeenCalledWith(
                AT,
                `${JOB_ID}:force`,
                'G1',
            );
            expect(jobIds()).toEqual([JOB_ID]);
        },
    );

    it('getState ответил «stuck», при перечитывании — «active»: задача :force жива, отметка не снимается', async () => {
        const force = queuedJob('active', { recount: true });
        force.getState
            .mockResolvedValueOnce('stuck')
            .mockResolvedValueOnce('active');
        const { scheduler, queue, recounts } = setup(null, true, force);
        await scheduler.schedule(request(false));
        expect(force.getState).toHaveBeenCalledTimes(2);
        expect(recounts.releaseStale).not.toHaveBeenCalled();
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('«stuck» дважды — задача :force мертва: отметка снята, обычная ставится', async () => {
        const force = queuedJob('stuck', { recount: true });
        const { scheduler, recounts, jobIds } = setup(null, true, force);
        await scheduler.schedule(request(false));
        expect(force.getState).toHaveBeenCalledTimes(2);
        expect(recounts.releaseStale).toHaveBeenCalled();
        expect(jobIds()).toEqual([JOB_ID]);
    });

    it.each([
        ['отчёт', request(true)],
        ['дайджест', digestRequest(true)],
    ])(
        '%s: основной слот свободен, но жива задача :force — второе «Пересчитать» не ставится',
        async (_title, job) => {
            const { scheduler, queue, recounts } = setup(
                null,
                true,
                queuedJob('waiting', { recount: true }),
            );
            await scheduler.schedule(job);
            expect(queue.dispatch).not.toHaveBeenCalled();
            expect(recounts.begin).not.toHaveBeenCalled();
        },
    );

    it('обычная выполняется и уже жива задача :force — отметка не ставится заново, второй :force нет', async () => {
        const { scheduler, queue, recounts } = setup(
            queuedJob('active'),
            true,
            queuedJob('active', { recount: true }),
        );
        await scheduler.schedule(request(true));
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(recounts.begin).not.toHaveBeenCalled();
    });

    it('«Пересчитать», отметка повисла, слот свободен — отметка снята, пересчёт тем же jobId', async () => {
        const { scheduler, recounts, jobIds } = setup(null, true, null);
        await scheduler.schedule(request(true));
        expect(recounts.releaseStale).toHaveBeenCalledWith(
            AT,
            `${JOB_ID}:force`,
            'G1',
        );
        expect(jobIds()).toEqual([JOB_ID]);
    });
});

describe('ReportJobScheduler: гонка «сняли повисшую отметку» и нового «Пересчитать»', () => {
    /** Redis в памяти: get/exists, транзакция set, Lua снятия отметок. */
    const memoryRedis = () => {
        const store = new Map<string, string>();
        const transaction = {
            set: (key: string, value: string) => {
                store.set(key, value);
                return transaction;
            },
            exec: () => Promise.resolve([]),
        };
        const client = {
            get: (key: string) => Promise.resolve(store.get(key) ?? null),
            exists: (key: string) => Promise.resolve(store.has(key) ? 1 : 0),
            multi: () => transaction,
            eval: (script: string, _keys: number, ...args: string[]) => {
                if (script === REPORT_RECOUNT_RELEASE_STALE_SCRIPT) {
                    const [mark, generation, token, expected] = args;
                    const same =
                        store.get(mark) === token &&
                        (store.get(generation) ?? '') === expected;
                    if (same) store.delete(mark);
                    return Promise.resolve(same ? 1 : 0);
                }
                const [mark, token] = args;
                if (store.get(mark) !== token) return Promise.resolve(0);
                store.delete(mark);
                return Promise.resolve(1);
            },
        };
        return { getClient: () => client };
    };

    it('новое нажатие между проверкой :force и снятием — его отметка не снимается', async () => {
        const marks = new ReportRecountMarkService(memoryRedis() as never);
        const forceId = `${JOB_ID}:force`;
        // Повисшая отметка прежнего пересчёта (задачи :force уже нет).
        await marks.begin(AT, forceId, new Date('2026-12-21T09:00:00Z'));
        const queue = {
            dispatch: jest.fn(() => Promise.resolve(undefined)),
            getJob: jest.fn(async (_queue: QueueNames, id: string) => {
                if (id.endsWith(':force')) {
                    // Пока проверяли задачу, пришло новое «Пересчитать».
                    await marks.begin(
                        AT,
                        forceId,
                        new Date('2026-12-21T09:05:00Z'),
                    );
                }
                return null;
            }),
        };
        const scheduler = new ReportJobScheduler(queue as never, marks);

        await scheduler.schedule(request(false));

        expect(await marks.isMarked(AT)).toBe(true);
    });

    it('без нового нажатия повисшая отметка снимается', async () => {
        const marks = new ReportRecountMarkService(memoryRedis() as never);
        await marks.begin(
            AT,
            `${JOB_ID}:force`,
            new Date('2026-12-21T09:00:00Z'),
        );
        const queue = {
            dispatch: jest.fn(() => Promise.resolve(undefined)),
            getJob: jest.fn(() => Promise.resolve(null)),
        };
        const scheduler = new ReportJobScheduler(queue as never, marks);

        await scheduler.schedule(request(false));

        expect(await marks.isMarked(AT)).toBe(false);
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
    });
});
