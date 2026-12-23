import { Logger, NotFoundException } from '@nestjs/common';
import { JobNames, QueueNames } from '@lib/queue';
import {
    KPI_TASK_STORE_JOB_OPTIONS,
    kpiTaskStoreJobId,
} from '../constants/kpi-task-store-jobs.const';
import { KpiTaskStoreJobsService } from '../services/kpi-task-store-jobs.service';

const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-23T19:00:00Z');

const setup = (busy: unknown[] = [], markerFree = true) => {
    const queue = { getJobs: jest.fn(() => Promise.resolve(busy)) };
    const dispatcher = {
        dispatch: jest.fn(() => Promise.resolve({})),
        getQueue: jest.fn(() => queue),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const client = {
        set: jest.fn(() => Promise.resolve(markerFree ? 'OK' : null)),
    };
    return {
        service: new KpiTaskStoreJobsService(
            dispatcher as never,
            portals as never,
            { getClient: () => client } as never,
        ),
        dispatcher,
        portals,
        queue,
        client,
    };
};

describe('KpiTaskStoreJobsService.reload', () => {
    it('полная перечитка: джоба full-reload в своей очереди, jobId с временем постановки', async () => {
        const { service, dispatcher } = setup();
        const result = await service.reload(
            { domain: DOMAIN, scope: 'full' },
            NOW,
        );
        const jobId = `kpi-task-store:admin:full-reload:${DOMAIN}:${NOW.getTime()}`;
        expect(result).toEqual(
            expect.objectContaining({
                domain: DOMAIN,
                scope: 'full',
                kind: 'full-reload',
                status: 'queued',
                jobId,
            }),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_TASK_STORE,
            JobNames.KPI_TASK_STORE_TASK,
            {
                kind: 'full-reload',
                domain: DOMAIN,
                trigger: 'admin',
                slot: String(NOW.getTime()),
            },
            jobId,
            KPI_TASK_STORE_JOB_OPTIONS,
        );
    });

    it('перечитка открытых — джоба open-reload', async () => {
        const { service, dispatcher } = setup();
        const result = await service.reload(
            { domain: DOMAIN, scope: 'open' },
            NOW,
        );
        expect(result.kind).toBe('open-reload');
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_TASK_STORE,
            JobNames.KPI_TASK_STORE_TASK,
            expect.objectContaining({ kind: 'open-reload' }),
            expect.stringContaining('kpi-task-store:admin:open-reload:'),
            KPI_TASK_STORE_JOB_OPTIONS,
        );
    });

    it('у портала уже ждёт перечитка — новая не ставится; дочитки и чужие порталы не мешают', async () => {
        const free = setup([
            { data: { kind: 'delta', domain: DOMAIN } },
            { data: { kind: 'full-reload', domain: 'other.bitrix24.ru' } },
            null,
        ]);
        expect(
            (await free.service.reload({ domain: DOMAIN, scope: 'full' }, NOW))
                .status,
        ).toBe('queued');
        const busy = setup([{ data: { kind: 'open-reload', domain: DOMAIN } }]);
        const result = await busy.service.reload(
            { domain: DOMAIN, scope: 'full' },
            NOW,
        );
        expect(result).toEqual(
            expect.objectContaining({ status: 'already-running', jobId: null }),
        );
        expect(busy.dispatcher.dispatch).not.toHaveBeenCalled();
        expect(busy.queue.getJobs).toHaveBeenCalledWith([
            'waiting',
            'active',
            'delayed',
        ]);
    });

    it('маркер постановки уже стоит (второй клик) — новая не ставится', async () => {
        const { service, dispatcher, client } = setup([], false);
        const result = await service.reload(
            { domain: DOMAIN, scope: 'open' },
            NOW,
        );
        expect(result.status).toBe('already-running');
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(client.set).toHaveBeenCalledWith(
            `kpi-task-store:enqueue-marker:${DOMAIN}`,
            '1',
            'EX',
            60,
            'NX',
        );
    });

    it('портала нет — 404, ничего не ставится', async () => {
        const { service, dispatcher, portals } = setup();
        portals.requirePortalId.mockRejectedValueOnce(
            new NotFoundException('нет портала'),
        );
        await expect(
            service.reload({ domain: DOMAIN, scope: 'full' }, NOW),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });
});

describe('KpiTaskStoreJobsService.enqueue и jobId', () => {
    it('расписание: проход ставится с jobId из джобы', async () => {
        const { service, dispatcher } = setup();
        const job = {
            kind: 'delta',
            domain: DOMAIN,
            trigger: 'schedule',
            slot: '2026-12-23T09:15',
        } as const;
        const jobId = await service.enqueue(job);
        expect(jobId).toBe(
            `kpi-task-store:schedule:delta:${DOMAIN}:2026-12-23T09:15`,
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_TASK_STORE,
            JobNames.KPI_TASK_STORE_TASK,
            job,
            jobId,
            KPI_TASK_STORE_JOB_OPTIONS,
        );
    });

    it('постановка дочитки по расписанию — строкой debug (каждый интервал у каждого портала), ночь и кнопка — log', async () => {
        const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        const debug = jest
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation();
        const { service } = setup();
        await service.enqueue({
            kind: 'delta',
            domain: DOMAIN,
            trigger: 'schedule',
            slot: '2026-12-23T09:15',
        });
        expect(debug).toHaveBeenCalledWith(
            expect.stringContaining('delta (schedule) →'),
        );
        expect(log).not.toHaveBeenCalled();
        await service.enqueue({
            kind: 'open-reload',
            domain: DOMAIN,
            trigger: 'nightly',
            slot: '2026-12-24',
        });
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('open-reload (nightly) →'),
        );
        jest.restoreAllMocks();
    });

    it('ночь — один jobId на портал и местную дату, какой бы проход ни выбрал тик', () => {
        const night = {
            domain: DOMAIN,
            trigger: 'nightly',
            slot: '2026-12-27',
        } as const;
        const full = kpiTaskStoreJobId({ ...night, kind: 'full-reload' });
        const open = kpiTaskStoreJobId({ ...night, kind: 'open-reload' });
        expect(full).toBe(`kpi-task-store:nightly:${DOMAIN}:2026-12-27`);
        expect(open).toBe(full);
    });

    it('опции: без повторов, таймаут с запасом на полную перечитку', () => {
        expect(KPI_TASK_STORE_JOB_OPTIONS).toEqual({
            attempts: 1,
            timeout: 3_600_000,
            removeOnComplete: 100,
            removeOnFail: 50,
        });
    });
});
