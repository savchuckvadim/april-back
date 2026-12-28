import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { QueueDispatcherService } from '../dispatch/queue-dispatcher.service';
import { QueueNames } from '../constants/queue-names.enum';
import { JobNames } from '../constants/job-names.enum';

describe('QueueDispatcherService: сервисные сигналы', () => {
    it('задание уходит в свою очередь с ключом портала', async () => {
        const queues = new Map(
            Object.values(QueueNames).map(name => [
                name,
                { name, add: jest.fn().mockResolvedValue({ id: name }) },
            ]),
        );
        const moduleRef = await Test.createTestingModule({
            providers: [
                QueueDispatcherService,
                ...[...queues].map(([name, queue]) => ({
                    provide: getQueueToken(name),
                    useValue: queue,
                })),
            ],
        }).compile();

        const data = { domain: 'service-test.bitrix24.ru' };
        await moduleRef
            .get(QueueDispatcherService)
            .dispatch(
                QueueNames.SERVICE_SIGNALS,
                JobNames.SERVICE_SIGNALS_RUN,
                data,
                'service-test.bitrix24.ru:run',
                { attempts: 1 },
            );
        expect(
            queues.get(QueueNames.SERVICE_SIGNALS)?.add,
        ).toHaveBeenCalledWith(JobNames.SERVICE_SIGNALS_RUN, data, {
            attempts: 1,
            jobId: 'service-test.bitrix24.ru:run',
        });
    });
});
