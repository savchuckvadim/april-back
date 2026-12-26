import Bull from 'bull';
import type { Job, Queue } from 'bull';
import { StrictQueueWorker } from '../strict-queue-worker';
import { closeQueue } from './helpers/bull-connections';

/** Цикл разбора Bull — закрытые методы, на которые опирается StrictQueueWorker. */
interface BullLoop {
    processJobs(index: string, done: () => void): void;
    getNextJob: () => Promise<Job | undefined>;
}

/** Порт, который никто не слушает: Redis недоступен. */
const NO_REDIS = { host: '127.0.0.1', port: 1, disconnectTimeout: 10 };

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

/**
 * Настоящая очередь Bull без Redis. Держит договорённости с закрытыми полями
 * Bull: обновили пакет, и они разошлись — упадёт здесь, а не на серверах.
 */
describe('StrictQueueWorker поверх настоящего Bull', () => {
    let queue: Queue;
    let worker: StrictQueueWorker;

    /** Bull пишет сюда итог задачи: выполнена или упала. */
    const finish = jest
        .fn<Promise<null>, [id: string, outcome: string]>()
        .mockResolvedValue(null);

    const job = (id: string) =>
        ({
            id,
            name: 'job',
            opts: {},
            moveToCompleted: () => finish(id, 'completed'),
            moveToFailed: () => finish(id, 'failed'),
        }) as unknown as Job;

    /** Цикл Bull, которому Redis «отдаёт» перечисленные задачи. */
    const runLoop = (...jobs: Job[]) => {
        const loop = queue as unknown as BullLoop;
        const nextJob = jest.fn(
            () => jobs.shift() ?? new Promise<undefined>(() => undefined),
        );
        loop.getNextJob = async () => nextJob();
        loop.processJobs('job:0', () => undefined);
        return nextJob;
    };

    beforeEach(() => {
        finish.mockClear();
        queue = new Bull('acts', { redis: NO_REDIS });
        worker = new StrictQueueWorker(queue, 100);
    });

    afterEach(() => closeQueue(queue));

    it('Redis недоступен — закрыть очередь до старта можно сразу, приложение не виснет', async () => {
        const startedAt = Date.now();
        await worker.closeBeforeStart(() => null);

        expect(Date.now() - startedAt).toBeLessThan(500);
        await expect(queue.isPaused(true)).resolves.toBe(true);
    });

    it('обработчик виден сразу после подключения', () => {
        expect(worker.hasProcessor()).toBe(false);
        queue.process('job', () => Promise.resolve()).catch(() => undefined);
        expect(worker.hasProcessor()).toBe(true);
    });

    it('закрытая до старта очередь не спрашивает задач, пока её не откроют', async () => {
        const handled: string[] = [];
        await worker.closeBeforeStart(() => 1);
        queue
            .process('job', ({ id }: Job) => {
                handled.push(String(id));
                return Promise.resolve();
            })
            .catch(() => undefined);
        const nextJob = runLoop(job('1'));

        await tick();
        expect(nextJob).not.toHaveBeenCalled();

        await worker.resume();
        await tick();
        expect(handled).toEqual(['1']);
    });

    it('задачи прежнего владельца возвращает по ключам и пределу самого Bull', async () => {
        const evalSpy = jest
            .spyOn(queue.client, 'eval')
            .mockResolvedValueOnce([0, 2, 1])
            .mockResolvedValueOnce(null);

        await expect(worker.reclaimJobs('owner', 'ours')).resolves.toEqual({
            locked: 0,
            returned: 2,
            exhausted: 1,
        });
        await expect(worker.reclaimJobs('owner', 'ours')).resolves.toBeNull();
        expect(evalSpy).toHaveBeenCalledWith(
            expect.any(String),
            4,
            'owner',
            'bull:acts:active',
            'bull:acts:wait',
            'bull:acts:stalled',
            'ours',
            'bull:acts:',
            1,
        );
    });

    it('задачу без разрешения Bull до обработчика не доводит, а возвращает в начало очереди', async () => {
        const handled: string[] = [];
        const evalSpy = jest.spyOn(queue.client, 'eval').mockResolvedValue(1);
        // Первую задачу Bull взял, когда владения ещё не было.
        const currentTerm = jest.fn((): number | null => 1);
        currentTerm.mockReturnValueOnce(null);
        await worker.closeBeforeStart(currentTerm);
        queue
            .process('job', ({ id }: Job) => {
                handled.push(String(id));
                return Promise.resolve();
            })
            .catch(() => undefined);
        runLoop(job('1'), job('2'));
        await worker.resume();
        await tick();

        expect(handled).toEqual(['2']);
        // Ни «выполнена», ни «упала»: задача осталась ждать своего владельца.
        expect(finish.mock.calls).toEqual([['2', 'completed']]);
        expect(evalSpy).toHaveBeenCalledWith(
            expect.any(String),
            4,
            'bull:acts:1:lock',
            'bull:acts:active',
            'bull:acts:wait',
            'bull:acts:stalled',
            expect.any(String),
            '1',
        );
    });
});
