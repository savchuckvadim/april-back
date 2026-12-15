import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import {
    REPORT_JOB_OPTIONS,
    ReportJobScheduler,
    type ReportJobRequest,
} from '../services/report-job.scheduler';

const JOB_ID = 'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1';

const request = (forceRefresh: boolean): ReportJobRequest<{ n: number }> => ({
    name: JobNames.SALES_KPI_REPORT_GENERATE,
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:2026-07-01_2026-07-30:1',
    jobId: JOB_ID,
    data: { n: 1 },
    forceRefresh,
});

/** Задача в очереди с этим jobId: состояние и удаление. */
const queuedJob = (state: string, removeFails = false) => ({
    getState: jest.fn(() => Promise.resolve(state)),
    remove: jest.fn(() =>
        removeFails
            ? Promise.reject(new Error('job is locked'))
            : Promise.resolve(undefined),
    ),
});

const setup = (
    existing: ReturnType<typeof queuedJob> | null = null,
    marked = false,
) => {
    const queue = {
        dispatch: jest.fn<
            Promise<undefined>,
            [QueueNames, JobNames, unknown, string, unknown]
        >(() => Promise.resolve(undefined)),
        getJob: jest.fn(() => Promise.resolve(existing)),
    };
    const recounts = {
        isMarked: jest.fn(() => Promise.resolve(marked)),
        mark: jest.fn(() => Promise.resolve(undefined)),
    };
    const scheduler = new ReportJobScheduler(queue as never, recounts as never);
    return { scheduler, queue, recounts };
};

describe('ReportJobScheduler: «Пересчитать» без двойного расчёта', () => {
    it('обычная задача — по jobId (дубли схлопывает Bull)', async () => {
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
        const { scheduler, queue, recounts } = setup(null, true);
        await scheduler.schedule(request(false));
        expect(recounts.isMarked).toHaveBeenCalledWith(
            'kpi-report',
            'example.bitrix24.ru',
            'v3:result:2026-07-01_2026-07-30:1',
        );
        expect(queue.dispatch).not.toHaveBeenCalled();
    });

    it('«Пересчитать» без задачи в очереди — тот же jobId, без отметки', async () => {
        const { scheduler, queue, recounts } = setup();
        await scheduler.schedule(request(true));
        expect(queue.dispatch).toHaveBeenCalledTimes(1);
        expect(queue.dispatch.mock.calls[0][3]).toBe(JOB_ID);
        expect(recounts.mark).not.toHaveBeenCalled();
    });

    it.each(['waiting', 'delayed'])(
        '«Пересчитать» при ждущей (%s) обычной — она удаляется, пересчёт тем же jobId: один расчёт',
        async state => {
            const existing = queuedJob(state);
            const { scheduler, queue, recounts } = setup(existing);
            await scheduler.schedule(request(true));
            expect(existing.remove).toHaveBeenCalled();
            expect(queue.dispatch).toHaveBeenCalledTimes(1);
            expect(queue.dispatch.mock.calls[0][3]).toBe(JOB_ID);
            expect(recounts.mark).not.toHaveBeenCalled();
        },
    );

    it('«Пересчитать» при выполняющейся обычной — своя задача :force и отметка «идёт пересчёт»', async () => {
        const existing = queuedJob('active');
        const { scheduler, queue, recounts } = setup(existing);
        await scheduler.schedule(request(true));
        expect(existing.remove).not.toHaveBeenCalled();
        expect(recounts.mark).toHaveBeenCalledWith(
            'kpi-report',
            'example.bitrix24.ru',
            'v3:result:2026-07-01_2026-07-30:1',
        );
        expect(queue.dispatch.mock.calls[0][3]).toBe(`${JOB_ID}:force`);
    });

    it('обычная взялась в работу между проверкой и удалением — как выполняющаяся', async () => {
        const existing = queuedJob('waiting', true);
        const { scheduler, queue, recounts } = setup(existing);
        await scheduler.schedule(request(true));
        expect(recounts.mark).toHaveBeenCalled();
        expect(queue.dispatch.mock.calls[0][3]).toBe(`${JOB_ID}:force`);
    });
});
