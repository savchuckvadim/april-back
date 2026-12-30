import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CallEventQueueService } from '../queue/call-event-queue.service';
import { callingEventDto } from './helpers/call-event.fixture';

const OPERATION_ID = '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d';

/** Очередь, в которой уже лежит задание с тем же номером (или его нет). */
const queueWith = (previous: { isFailed: boolean } | null) => {
    const retry = jest.fn();
    const dispatch = jest.fn();
    const getJob = jest.fn().mockResolvedValue(
        previous && {
            isFailed: () => Promise.resolve(previous.isFailed),
            retry,
        },
    );
    const service = new CallEventQueueService({
        dispatch,
        getJob,
    } as unknown as QueueDispatcherService);

    return { service, dispatch, getJob, retry };
};

const reportWithNumber = (): CallingEventDto => ({
    ...callingEventDto(),
    operationId: OPERATION_ID,
});

describe('постановка отчёта в очередь', () => {
    it('старая форма номера отправки не шлёт: номер заданию даёт очередь', async () => {
        const { service, dispatch, getJob } = queueWith(null);
        const dto = callingEventDto();

        await service.enqueue(dto);

        expect(getJob).not.toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledWith(
            QueueNames.SERVICE_CALL_EVENT,
            JobNames.SERVICE_CALL_EVENT,
            dto,
            undefined,
            expect.objectContaining({
                attempts: 3,
                backoff: { type: 'exponential', delay: 60_000 },
                removeOnComplete: expect.anything() as unknown,
                removeOnFail: expect.anything() as unknown,
            }),
        );
    });

    it.each([
        ['первая отправка', null],
        ['отчёт ещё обрабатывается или уже готов', { isFailed: false }],
    ])(
        '%s — номер задания один и тот же, второе Bull не поставит',
        async (_name, previous) => {
            const { service, dispatch, retry } = queueWith(previous);

            await service.enqueue(reportWithNumber());

            expect((dispatch.mock.calls as unknown[][])[0][3]).toBe(
                `report_${OPERATION_ID}`,
            );
            expect(retry).not.toHaveBeenCalled();
        },
    );

    it('сорвавшийся отчёт отправили снова — продолжается прежнее задание', async () => {
        const { service, dispatch, getJob, retry } = queueWith({
            isFailed: true,
        });

        await service.enqueue(reportWithNumber());

        expect(getJob).toHaveBeenCalledWith(
            QueueNames.SERVICE_CALL_EVENT,
            `report_${OPERATION_ID}`,
        );
        expect(retry).toHaveBeenCalledTimes(1);
        expect(dispatch).not.toHaveBeenCalled();
    });
});
