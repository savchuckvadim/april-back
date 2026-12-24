import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { QueueDispatcherService } from '../dispatch/queue-dispatcher.service';
import { QueueNames } from '../constants/queue-names.enum';
import { JobNames } from '../constants/job-names.enum';

/**
 * Хранилище задач — своя очередь kpi-task-store: без ветки в getQueue
 * постановка перечитки из админки падала бы с «Unknown queue name».
 */
describe('QueueDispatcherService: хранилище задач группы обзвона', () => {
    const makeQueue = (name: string) => ({
        name,
        add: jest.fn().mockResolvedValue({ id: `${name}-job` }),
        getJob: jest.fn(),
    });

    it('getQueue отдаёт свою очередь, dispatch ставит джобу с jobId', async () => {
        const queues = new Map(
            Object.values(QueueNames).map(name => [name, makeQueue(name)]),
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
        const dispatcher = moduleRef.get(QueueDispatcherService);
        const queue = queues.get(QueueNames.KPI_TASK_STORE);

        expect(QueueNames.KPI_TASK_STORE).toBe('kpi-task-store');
        expect(JobNames.KPI_TASK_STORE_TASK).toBe('kpi-task-store-task');
        expect(dispatcher.getQueue(QueueNames.KPI_TASK_STORE)).toBe(queue);
        expect(dispatcher.getQueue(QueueNames.KPI_DAY_STORE)).not.toBe(queue);

        const data = { kind: 'full-reload', domain: 'garant.bitrix24.ru' };
        const jobId = 'kpi-task-store:admin:full-reload:garant.bitrix24.ru:1';
        await dispatcher.dispatch(
            QueueNames.KPI_TASK_STORE,
            JobNames.KPI_TASK_STORE_TASK,
            data,
            jobId,
            { attempts: 1 },
        );
        expect(queue?.add).toHaveBeenCalledWith(
            JobNames.KPI_TASK_STORE_TASK,
            data,
            { attempts: 1, jobId },
        );
    });
});
