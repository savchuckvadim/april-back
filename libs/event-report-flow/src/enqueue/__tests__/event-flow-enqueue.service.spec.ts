import { ConflictException } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { EnumEventFlowStatus } from '../../status/event-flow-operation.dto';
import { EventFlowSubjectLockService } from '../../subject-lock/event-flow-subject-lock.service';
import { EventReportJournalStore } from '../../journal/event-report-journal.store';
import { EVENT_REPORT_RETRY_SOURCE } from '../../journal/event-report-journal.types';
import { EventFlowEnqueueService } from '../event-flow-enqueue.service';
import { FakeRedis } from '../../__tests__/fake-redis.fixture';
import { makeMemoryStatuses } from '../../__tests__/status.fixture';
import {
    JOURNAL_DOMAIN as DOMAIN,
    JOURNAL_OPERATION_ID as OP,
    makeJournalDraft,
} from '../../__tests__/journal-draft.fixture';

/**
 * Постановка отчёта — одна на приём отчёта (event-sales) и «Повторить» в
 * админке: замок дела, статус «в очереди», журнал, джоб воркеру.
 */
const LOCK_KEY = `event-sales-flow:subject:${DOMAIN}:task:828507`;

type DispatchArgs = [
    QueueNames,
    JobNames,
    { operationId: string },
    string,
    object,
];

const make = () => {
    const redis = new FakeRedis();
    const statuses = makeMemoryStatuses();
    const lock = new EventFlowSubjectLockService(redis.asService(), statuses);
    const journal = new EventReportJournalStore(redis.asService());
    const dispatch = jest.fn<Promise<object>, DispatchArgs>(() =>
        Promise.resolve({}),
    );
    const service = new EventFlowEnqueueService(
        { dispatch } as unknown as QueueDispatcherService,
        statuses,
        lock,
        journal,
    );
    const request = (
        over: Partial<Parameters<typeof service.enqueue>[0]> = {},
    ) => ({
        domain: DOMAIN,
        operationId: OP,
        dto: { domain: DOMAIN },
        subject: makeJournalDraft().lockSubject,
        previousFailure: null,
        journal: makeJournalDraft(),
        retry: null,
        ...over,
    });
    return { redis, statuses, journal, dispatch, service, request };
};

describe('EventFlowEnqueueService', () => {
    it('первая отправка: дело занято, «в очереди», журнал, джоб с id операции', async () => {
        const { redis, statuses, journal, dispatch, service, request } = make();

        const operation = await service.enqueue(request());

        expect(operation).toMatchObject({
            operationId: OP,
            status: EnumEventFlowStatus.QUEUED,
        });
        expect((await statuses.get(DOMAIN, OP))?.status).toBe(
            EnumEventFlowStatus.QUEUED,
        );
        expect(redis.values.get(LOCK_KEY)).toBe(OP);
        expect((await journal.read(DOMAIN, OP))?.outcome.status).toBe(
            EnumEventFlowStatus.QUEUED,
        );
        expect(dispatch).toHaveBeenCalledWith(
            QueueNames.EVENT_SALES_FLOW,
            JobNames.EVENT_SALES_FLOW,
            {
                operationId: OP,
                domain: DOMAIN,
                socketId: undefined,
                dto: { domain: DOMAIN },
            },
            OP,
            { removeOnComplete: true, removeOnFail: true },
        );
    });

    it('повтор упавшего: свой id джоба от времени провала, строка повтора в журнале', async () => {
        const { journal, dispatch, service, request } = make();
        const retry = {
            at: '2026-12-04T09:00:00.000Z',
            source: EVENT_REPORT_RETRY_SOURCE.admin,
            by: 'vadim',
        };

        await service.enqueue(
            request({
                previousFailure: { finishedAt: '2026-12-04T08:09:47.000Z' },
                retry,
            }),
        );

        expect(dispatch.mock.calls[0][3]).toBe(
            `${OP}:retry:${Date.parse('2026-12-04T08:09:47.000Z')}`,
        );
        expect((await journal.read(DOMAIN, OP))?.retries).toEqual([retry]);
    });

    it('дело занято другим отчётом — 409, ничего не поставлено и не записано', async () => {
        const { redis, statuses, dispatch, service, request } = make();
        await statuses.setQueued(DOMAIN, 'op-other', new Date().toISOString());
        redis.values.set(LOCK_KEY, 'op-other');

        await expect(service.enqueue(request())).rejects.toBeInstanceOf(
            ConflictException,
        );

        expect(await statuses.get(DOMAIN, OP)).toBeNull();
        expect(dispatch).not.toHaveBeenCalled();
        expect(redis.values.get(LOCK_KEY)).toBe('op-other');
    });

    it('очередь не приняла джоб — дело освобождено, ошибка наружу', async () => {
        const { redis, dispatch, service, request } = make();
        dispatch.mockRejectedValueOnce(new Error('bull down'));

        await expect(service.enqueue(request())).rejects.toThrow('bull down');

        expect(redis.values.has(LOCK_KEY)).toBe(false);
    });

    it('журнал пишется до джоба: воркер найдёт запись для своего итога', async () => {
        const { journal, dispatch, service, request } = make();
        const recordQueued = jest.spyOn(journal, 'recordQueued');

        await service.enqueue(request());

        expect(recordQueued.mock.invocationCallOrder[0]).toBeLessThan(
            dispatch.mock.invocationCallOrder[0],
        );
    });

    it('сбой Redis журнала не мешает поставить отчёт', async () => {
        const { journal, dispatch, service, request } = make();
        jest.spyOn(journal, 'read').mockRejectedValueOnce(
            new Error('redis down'),
        );

        await expect(service.enqueue(request())).resolves.toMatchObject({
            status: EnumEventFlowStatus.QUEUED,
        });
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
});
