import { JobNames, QueueNames } from '@lib/queue';
import {
    ServiceCronJob,
    ServiceCronJobsService,
} from '../../cron-portals/service-cron-jobs.service';
import { SchedulerService } from '../services/shcedler.service';

describe('расписания по сервисным сделкам', () => {
    it('у каждого — своя настройка портала и своя очередь', async () => {
        const enqueue = jest
            .fn<Promise<void>, [ServiceCronJob]>()
            .mockResolvedValue(undefined);
        const scheduler = new SchedulerService({
            enqueue,
        } as unknown as ServiceCronJobsService);

        await scheduler.moveDeals();
        await scheduler.checkDealsEveryWeek();
        await scheduler.actualizeDealsFinServicesWithTasks();

        expect(
            enqueue.mock.calls.map(([{ enabledBy, queue, job, data }]) => ({
                enabledBy,
                queue,
                job,
                data,
            })),
        ).toEqual([
            {
                enabledBy: 'dealStagesEnabled',
                queue: QueueNames.SERVICE_DEALS_SCHEDULE,
                job: JobNames.SERVICE_DEAL_MOVE_STAGES,
                data: undefined,
            },
            {
                enabledBy: 'dealCheckEnabled',
                queue: QueueNames.SERVICE_DEALS_ORDER,
                job: JobNames.SERVICE_DEALS_ORDER,
                data: undefined,
            },
            {
                enabledBy: 'actsRefreshEnabled',
                queue: QueueNames.SERVICE_GENERATE_ACTS,
                job: JobNames.SERVICE_GENERATE_ACTS,
                data: { withTasks: true },
            },
        ]);
    });
});
