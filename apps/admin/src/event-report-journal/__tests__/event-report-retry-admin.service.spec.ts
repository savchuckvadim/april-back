import { ConflictException, NotFoundException } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    EVENT_REPORT_FAILURE_STAGE,
    EnumEventFlowStatus,
    EventFlowEnqueueService,
    EventFlowSubjectLockService,
    EventReportJournalStore,
} from '@lib/event-report-flow';
import { FakeRedis } from '@lib/event-report-flow/__tests__/fake-redis.fixture';
import { makeMemoryStatuses } from '@lib/event-report-flow/__tests__/status.fixture';
import {
    JOURNAL_DOMAIN as DOMAIN,
    JOURNAL_OPERATION_ID as OP,
    makeJournalDraft,
} from '@lib/event-report-flow/__tests__/journal-draft.fixture';
import { EventReportRetryAdminService } from '../services/event-report-retry-admin.service';
import { EVENT_REPORT_JOURNAL_MESSAGE } from '../lib/event-report-journal.messages';

/**
 * «Повторить» из админки — та же постановка, что у кнопки во фрейме:
 * настоящие журнал, статус операции, замок дела и постановка (Redis и
 * кэш — в памяти).
 */
const LOCK_KEY = `event-sales-flow:subject:${DOMAIN}:task:828507`;
const FAILED_AT = '2026-12-04T08:09:47.000Z';

type DispatchArgs = [
    QueueNames,
    JobNames,
    { operationId: string; dto: unknown },
    string,
    object,
];

const setup = async (outcome: 'failed' | 'running' | 'done' = 'failed') => {
    const redis = new FakeRedis();
    const statuses = makeMemoryStatuses();
    const journal = new EventReportJournalStore(redis.asService());
    const lock = new EventFlowSubjectLockService(redis.asService(), statuses);
    const dispatch = jest.fn<Promise<object>, DispatchArgs>(() =>
        Promise.resolve({}),
    );
    const enqueue = new EventFlowEnqueueService(
        { dispatch } as unknown as QueueDispatcherService,
        statuses,
        lock,
        journal,
    );
    const service = new EventReportRetryAdminService(
        journal,
        statuses,
        enqueue,
    );

    // Отчёт принят, воркер взял его и (по сценарию) уронил или выполнил.
    await journal.recordQueued(
        makeJournalDraft(),
        '2026-12-04T08:09:44.000Z',
        null,
    );
    const queued = await statuses.setQueued(
        DOMAIN,
        OP,
        '2026-12-04T08:09:44.000Z',
    );
    const running = await statuses.setRunning(
        DOMAIN,
        queued,
        '2026-12-04T08:09:45.000Z',
    );
    await journal.markRunning(DOMAIN, OP, '2026-12-04T08:09:45.000Z');
    if (outcome === 'failed') {
        await journal.markFailed(DOMAIN, OP, {
            at: FAILED_AT,
            stage: EVENT_REPORT_FAILURE_STAGE.write,
            screen: 'часть могла сохраниться',
            journal: 'status code 500',
        });
        await statuses.setFailed(
            DOMAIN,
            running,
            'часть могла сохраниться',
            FAILED_AT,
        );
    }
    if (outcome === 'done') {
        await journal.markDone(DOMAIN, OP, FAILED_AT);
        await statuses.setDone(
            DOMAIN,
            running,
            {
                success: true,
                commandsCount: 1,
                entityType: 'company',
                entityId: 1,
            },
            FAILED_AT,
        );
    }
    return { redis, statuses, journal, dispatch, service };
};

describe('EventReportRetryAdminService', () => {
    it('упавший → «в очереди» тем же operationId, дело занято, новый id джоба, повтор в журнале', async () => {
        const { redis, statuses, journal, dispatch, service } = await setup();

        const operation = await service.retry(DOMAIN, OP, 'vadim');

        expect(operation).toMatchObject({
            operationId: OP,
            status: EnumEventFlowStatus.QUEUED,
            error: null,
        });
        expect((await statuses.get(DOMAIN, OP))?.status).toBe(
            EnumEventFlowStatus.QUEUED,
        );
        expect(redis.values.get(LOCK_KEY)).toBe(OP);
        const [queue, job, data, jobId] = dispatch.mock.calls[0];
        expect([queue, job]).toEqual([
            QueueNames.EVENT_SALES_FLOW,
            JobNames.EVENT_SALES_FLOW,
        ]);
        expect(data.operationId).toBe(OP);
        expect(data.dto).toEqual(makeJournalDraft().dto);
        expect(jobId).toBe(`${OP}:retry:${Date.parse(FAILED_AT)}`);
        const entry = await journal.read(DOMAIN, OP);
        expect(entry?.retries).toEqual([
            { at: expect.any(String) as string, source: 'admin', by: 'vadim' },
        ]);
        expect(entry?.outcome.status).toBe(EnumEventFlowStatus.QUEUED);
    });

    it('статус операции истёк (час), журнал помнит провал — повтор ставится', async () => {
        const { statuses, dispatch, service } = await setup();
        jest.spyOn(statuses, 'get').mockResolvedValueOnce(null);

        await service.retry(DOMAIN, OP, 'vadim');

        expect(dispatch.mock.calls[0][3]).toBe(
            `${OP}:retry:${Date.parse(FAILED_AT)}`,
        );
    });

    it('дело уже занял другой отчёт — понятный отказ, повтор не поставлен', async () => {
        const { redis, statuses, dispatch, service } = await setup();
        await statuses.setQueued(DOMAIN, 'op-other', new Date().toISOString());
        redis.values.set(LOCK_KEY, 'op-other');

        const error = await service
            .retry(DOMAIN, OP, 'vadim')
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toContain(
            EVENT_REPORT_JOURNAL_MESSAGE.subjectBusy,
        );
        expect(dispatch).not.toHaveBeenCalled();
        expect((await statuses.get(DOMAIN, OP))?.status).toBe(
            EnumEventFlowStatus.FAILED,
        );
    });

    it('отчёт выполняется — отказ «уже выполняется»', async () => {
        const { dispatch, service } = await setup('running');

        await expect(service.retry(DOMAIN, OP, 'vadim')).rejects.toThrow(
            new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.active),
        );
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('отчёт выполнен — отказ «уже выполнен»', async () => {
        const { dispatch, service } = await setup('done');

        await expect(service.retry(DOMAIN, OP, 'vadim')).rejects.toThrow(
            new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.done),
        );
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('отчёта нет в журнале — 404', async () => {
        const { service } = await setup();

        await expect(
            service.retry(DOMAIN, 'op-unknown', null),
        ).rejects.toBeInstanceOf(NotFoundException);
    });
});
