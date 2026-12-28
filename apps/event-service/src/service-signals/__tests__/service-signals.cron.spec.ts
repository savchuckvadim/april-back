import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames, QueueNames } from '@lib/queue';
import { ScheduledJobData } from '../../cron-portals/scheduled-job';
import { ServiceCronJobsService } from '../../cron-portals/service-cron-jobs.service';
import { ServiceSignalsScheduler } from '../cron/service-signals.scheduler';
import { ServiceSignalsProcessor } from '../queue/service-signals.processor';
import { SignalReportStore } from '../services/signal-report.store';
import { ProcessServiceSignalsUseCase } from '../use-cases/process-service-signals.use-case';

const DOMAIN = 'one.bitrix24.ru';

describe('крон сервисных сигналов', () => {
    let errors: jest.SpyInstance;

    beforeEach(() => {
        errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('работает на порталах с включённой фоновой обработкой', async () => {
        const enqueue = jest.fn().mockResolvedValue(undefined);
        await new ServiceSignalsScheduler({
            enqueue,
        } as unknown as ServiceCronJobsService).tick();
        expect(enqueue).toHaveBeenCalledWith({
            enabledBy: 'signalsEnabled',
            title: 'Сервисные сигналы',
            queue: QueueNames.SERVICE_SIGNALS,
            job: JobNames.SERVICE_SIGNALS_RUN,
        });
    });

    it('сбой запуска: задание падает, в Telegram — не чаще раза в час', async () => {
        const processor = new ServiceSignalsProcessor(
            {
                execute: () => Promise.reject(new Error('портал не ответил')),
            } as unknown as ProcessServiceSignalsUseCase,
            {
                isFirst: jest
                    .fn()
                    .mockResolvedValueOnce(true)
                    .mockResolvedValue(false),
            } as unknown as SignalReportStore,
        );
        const job = {
            data: { domain: DOMAIN },
        } as Job<ScheduledJobData>;
        await expect(processor.handleRun(job)).rejects.toThrow('не ответил');
        await expect(processor.handleRun(job)).rejects.toThrow('не ответил');
        expect(errors.mock.calls.map(([, meta]: unknown[]) => meta)).toEqual([
            { telegram: true, domain: DOMAIN },
            { telegram: false, domain: DOMAIN },
        ]);
    });
});
