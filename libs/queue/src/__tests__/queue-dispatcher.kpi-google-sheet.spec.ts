import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { QueueDispatcherService } from '../dispatch/queue-dispatcher.service';
import { QueueNames } from '../constants/queue-names.enum';
import { JobNames } from '../constants/job-names.enum';

/**
 * Запись в Google-таблицы — своя очередь kpi-google-sheet: без ветки в
 * getQueue постановка из админки падала бы с «Unknown queue name».
 */
describe('QueueDispatcherService: запись KPI в Google-таблицы', () => {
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
        const queue = queues.get(QueueNames.KPI_GOOGLE_SHEET);

        expect(QueueNames.KPI_GOOGLE_SHEET).toBe('kpi-google-sheet');
        expect(dispatcher.getQueue(QueueNames.KPI_GOOGLE_SHEET)).toBe(queue);

        await dispatcher.dispatch(
            QueueNames.KPI_GOOGLE_SHEET,
            JobNames.KPI_GOOGLE_SHEET_TASK,
            { kind: 'write', domain: 'alfacentr.bitrix24.ru' },
            'kpi-google-sheet:manual:alfacentr.bitrix24.ru:1',
            { attempts: 1 },
        );
        expect(queue?.add).toHaveBeenCalledWith(
            JobNames.KPI_GOOGLE_SHEET_TASK,
            { kind: 'write', domain: 'alfacentr.bitrix24.ru' },
            {
                attempts: 1,
                jobId: 'kpi-google-sheet:manual:alfacentr.bitrix24.ru:1',
            },
        );
    });
});
