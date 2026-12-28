import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { CallEventQueueService } from '../queue/call-event-queue.service';
import { callingEventDto } from './helpers/call-event.fixture';

describe('постановка отчёта в очередь', () => {
    it('повторы и срок хранения заданы, своего номера у задания нет', async () => {
        const dispatch = jest.fn();
        const dto = callingEventDto();
        await new CallEventQueueService({
            dispatch,
        } as unknown as QueueDispatcherService).enqueue(dto);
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
});
