import { Job } from 'bull';
import {
    QueueLaneAcquire,
    QueueLaneService,
} from '@lib/queue/concurrency/queue-lane.service';
import { PortalLaneJobData, PortalLaneRunner } from '../portal-lane.runner';

const setup = (lane: unknown, add = jest.fn().mockResolvedValue(undefined)) => {
    const acquire = jest.fn().mockResolvedValue(lane as QueueLaneAcquire);
    const runner = new PortalLaneRunner(
        { acquire } as unknown as QueueLaneService,
        'общая',
        '[тест]',
    );
    const job = {
        name: 'окно',
        timestamp: Date.now(),
        data: { domain: 'd.b24.ru' },
        queue: { add },
    } as unknown as Job<PortalLaneJobData>;
    return {
        runner,
        job,
        acquire,
        add,
        work: jest.fn().mockResolvedValue(undefined),
    };
};

describe('касса портала', () => {
    it('свободна: работа идёт, касса освобождается и при сбое', async () => {
        const release = jest.fn().mockResolvedValue(undefined);
        const { runner, job, acquire } = setup({ status: 'acquired', release });
        await expect(
            runner.run(job, () => Promise.reject(new Error('сбой'))),
        ).rejects.toThrow('сбой');
        expect(acquire).toHaveBeenCalledWith({
            queue: 'общая',
            lane: 'd.b24.ru',
        });
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('занята: задание уезжает в очередь с отсчётом ожидания', async () => {
        const { runner, job, add, work } = setup({ status: 'busy' });
        await runner.run(job, work);
        expect(work).not.toHaveBeenCalled();
        expect(add).toHaveBeenCalledWith(
            'окно',
            expect.objectContaining({
                domain: 'd.b24.ru',
                lane: expect.objectContaining({ retries: 1 }) as unknown,
            }),
            expect.objectContaining({ delay: 3000 }),
        );
    });

    it('занята и переложить не удалось: работа не теряется', async () => {
        const { runner, job, work } = setup(
            { status: 'busy' },
            jest.fn().mockRejectedValue(new Error('Redis')),
        );
        await runner.run(job, work);
        expect(work).toHaveBeenCalledTimes(1);
    });
});
