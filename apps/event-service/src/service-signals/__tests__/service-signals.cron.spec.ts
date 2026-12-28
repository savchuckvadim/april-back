import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { ServiceCronPortalsService } from '../../cron-portals/service-cron-portals.service';
import { ServiceSignalsScheduler } from '../cron/service-signals.scheduler';
import {
    ServiceSignalsJobData,
    ServiceSignalsProcessor,
} from '../queue/service-signals.processor';
import { SignalReportStore } from '../services/signal-report.store';
import { ProcessServiceSignalsUseCase } from '../use-cases/process-service-signals.use-case';

const [FIRST, SECOND] = ['one.bitrix24.ru', 'two.bitrix24.ru'];

describe('крон сервисных сигналов', () => {
    let errors: jest.SpyInstance;

    beforeEach(() => {
        errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const scheduler = (domains: string[], dispatch: jest.Mock) =>
        new ServiceSignalsScheduler(
            {
                list: () => Promise.resolve(domains),
            } as unknown as ServiceCronPortalsService,
            { dispatch } as unknown as QueueDispatcherService,
        );

    it('ставит по одному заданию на включённый портал', async () => {
        const dispatch = jest.fn().mockResolvedValue({});
        await scheduler([FIRST, SECOND], dispatch).tick();
        expect(dispatch.mock.calls).toEqual(
            [FIRST, SECOND].map(domain => [
                QueueNames.SERVICE_SIGNALS,
                JobNames.SERVICE_SIGNALS_RUN,
                { domain },
                `${domain}:run`,
                { attempts: 1, removeOnComplete: true, removeOnFail: true },
            ]),
        );
    });

    it('сбой одного портала не мешает остальным', async () => {
        const dispatch = jest
            .fn()
            .mockRejectedValueOnce(new Error('нет связи'))
            .mockResolvedValue({});
        await scheduler([FIRST, SECOND], dispatch).tick();
        expect(dispatch).toHaveBeenCalledTimes(2);
        expect(errors).toHaveBeenCalledTimes(1);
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
            data: { domain: FIRST },
        } as Job<ServiceSignalsJobData>;
        await expect(processor.handleRun(job)).rejects.toThrow('не ответил');
        await expect(processor.handleRun(job)).rejects.toThrow('не ответил');
        expect(errors.mock.calls.map(([, meta]: unknown[]) => meta)).toEqual([
            { telegram: true, domain: FIRST },
            { telegram: false, domain: FIRST },
        ]);
    });
});
