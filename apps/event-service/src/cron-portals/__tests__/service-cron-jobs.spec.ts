import { Logger } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { runScheduledJob } from '../scheduled-job';
import {
    ServiceCronJob,
    ServiceCronJobsService,
} from '../service-cron-jobs.service';
import { ServiceCronPortalsService } from '../service-cron-portals.service';

const [FIRST, SECOND] = ['one.bitrix24.ru', 'two.bitrix24.ru'];
const JOB: ServiceCronJob = {
    enabledBy: 'actsRefreshEnabled',
    title: 'Пересчёт актов',
    queue: QueueNames.SERVICE_GENERATE_ACTS,
    job: JobNames.SERVICE_GENERATE_ACTS,
    data: { withTasks: true },
};

describe('расписания отдела сервиса', () => {
    let errors: jest.SpyInstance;

    beforeEach(() => {
        errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const service = (list: jest.Mock, dispatch: jest.Mock) =>
        new ServiceCronJobsService(
            { list } as unknown as ServiceCronPortalsService,
            { dispatch } as unknown as QueueDispatcherService,
        );

    it('по одному заданию на портал, повторное до конца первого не встанет', async () => {
        const list = jest.fn().mockResolvedValue([FIRST, SECOND]);
        const dispatch = jest.fn().mockResolvedValue({});
        await service(list, dispatch).enqueue(JOB);

        expect(list).toHaveBeenCalledWith('actsRefreshEnabled');
        expect(dispatch.mock.calls).toEqual(
            [FIRST, SECOND].map(domain => [
                QueueNames.SERVICE_GENERATE_ACTS,
                JobNames.SERVICE_GENERATE_ACTS,
                { domain, withTasks: true },
                `${domain}:service-generate-acts`,
                { attempts: 1, removeOnComplete: true, removeOnFail: true },
            ]),
        );
    });

    it('сбой одного портала не мешает остальным и уходит в Telegram', async () => {
        const dispatch = jest
            .fn()
            .mockRejectedValueOnce(new Error('нет связи'))
            .mockResolvedValue({});
        await service(
            jest.fn().mockResolvedValue([FIRST, SECOND]),
            dispatch,
        ).enqueue(JOB);

        expect(dispatch).toHaveBeenCalledTimes(2);
        expect(errors.mock.calls).toEqual([
            [
                `Пересчёт актов ${FIRST}: задание не поставлено — нет связи`,
                { telegram: true, domain: FIRST },
            ],
        ]);
    });

    it('настройки не прочитаны — запуск пропущен, но не молча', async () => {
        const dispatch = jest.fn();
        await service(
            jest.fn().mockRejectedValue(new Error('база недоступна')),
            dispatch,
        ).enqueue(JOB);

        expect(dispatch).not.toHaveBeenCalled();
        expect(errors).toHaveBeenCalledWith(
            expect.stringMatching(/запуск пропущен.*база недоступна/),
            { telegram: true },
        );
    });

    it('сбой в воркере: сообщение с порталом, задание — упавшее', async () => {
        const logger = new Logger('test');
        await expect(
            runScheduledJob(
                { logger, title: 'Пересчёт актов', domain: FIRST },
                () => Promise.reject(new Error('нет смарт-процесса')),
            ),
        ).rejects.toThrow('нет смарт-процесса');
        expect(errors).toHaveBeenCalledWith(
            `Пересчёт актов ${FIRST}: не удалось — нет смарт-процесса`,
            { telegram: true, domain: FIRST },
        );
    });
});
