import {
    KPI_TASK_STORE_JOB_OPTIONS,
    kpiTaskStoreJobId,
    type KpiTaskStoreJob,
} from '../constants/kpi-task-store-jobs.const';
import { KpiTaskStoreJobsService } from '../services/kpi-task-store-jobs.service';

const DOMAIN = 'april-garant.bitrix24.ru';

const NIGHT: KpiTaskStoreJob = {
    kind: 'open-reload',
    domain: DOMAIN,
    trigger: 'nightly',
    slot: '2026-12-24',
};

const setup = (options: { busy?: unknown[]; existing?: unknown } = {}) => {
    const queue = {
        getJobs: jest.fn(() => Promise.resolve(options.busy ?? [])),
        getJob: jest.fn(() => Promise.resolve(options.existing ?? null)),
    };
    const dispatcher = {
        dispatch: jest.fn(() => Promise.resolve({})),
        getQueue: jest.fn(() => queue),
    };
    const service = new KpiTaskStoreJobsService(
        dispatcher as never,
        { requirePortalId: jest.fn() } as never,
        { getClient: jest.fn() } as never,
    );
    return { service, dispatcher, queue };
};

describe('KpiTaskStoreJobsService: повторы, «поставить один раз», ждущие проходы', () => {
    it('повтор после занятой полосы — свой jobId с номером попытки и отложенная постановка', async () => {
        const { service, dispatcher } = setup();
        const retry = { ...NIGHT, attempt: 2 };
        const jobId = await service.enqueue(retry, 60_000);
        expect(jobId).toBe(
            `kpi-task-store:nightly:${DOMAIN}:2026-12-24:retry2`,
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'kpi-task-store',
            'kpi-task-store-task',
            retry,
            jobId,
            { ...KPI_TASK_STORE_JOB_OPTIONS, delay: 60_000 },
        );
    });

    it('у первой постановки jobId без номера попытки (контракт части A не меняется)', () => {
        expect(kpiTaskStoreJobId(NIGHT)).toBe(
            `kpi-task-store:nightly:${DOMAIN}:2026-12-24`,
        );
        expect(kpiTaskStoreJobId({ ...NIGHT, attempt: 0 })).toBe(
            `kpi-task-store:nightly:${DOMAIN}:2026-12-24`,
        );
    });

    it('enqueueOnce: джобы с таким jobId нет — ставится; уже есть (даже выполненная) — null без постановки', async () => {
        const fresh = setup();
        expect(await fresh.service.enqueueOnce(NIGHT)).toBe(
            `kpi-task-store:nightly:${DOMAIN}:2026-12-24`,
        );
        expect(fresh.queue.getJob).toHaveBeenCalledWith(
            `kpi-task-store:nightly:${DOMAIN}:2026-12-24`,
        );
        expect(fresh.dispatcher.dispatch).toHaveBeenCalledTimes(1);

        const again = setup({ existing: { id: 'done' } });
        expect(await again.service.enqueueOnce(NIGHT)).toBeNull();
        expect(again.dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('hasPendingJob: ждущая дочитка портала — да; чужой портал и пустые записи — нет', async () => {
        const busy = setup({
            busy: [null, { data: { kind: 'delta', domain: DOMAIN } }],
        });
        expect(await busy.service.hasPendingJob(DOMAIN)).toBe(true);
        expect(busy.queue.getJobs).toHaveBeenCalledWith([
            'waiting',
            'active',
            'delayed',
        ]);
        const other = setup({
            busy: [
                null,
                { data: { kind: 'full-reload', domain: 'other.bitrix24.ru' } },
            ],
        });
        expect(await other.service.hasPendingJob(DOMAIN)).toBe(false);
    });
});
