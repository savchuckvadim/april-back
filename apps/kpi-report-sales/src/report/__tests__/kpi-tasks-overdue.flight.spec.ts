import { KpiTasksOverdueFlight } from '../use-cases/kpi-tasks-overdue.flight';
import type { KpiTasksOverdueCounts } from '../use-cases/kpi-report-extras.loader';

/** Счётчики задач для проверки: метка источника — в одном сотруднике. */
const counts = (tag: string): KpiTasksOverdueCounts =>
    new Map([[tag, tag.length]]);

/** Обещание, которое тест завершает сам. */
function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (error: Error) => void;
} {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((ok, fail) => {
        resolve = ok;
        reject = fail;
    });
    return { promise, resolve, reject };
}

describe('KpiTasksOverdueFlight', () => {
    it('путь Битрикса взял идущее чтение, оно упало — задачи читаются заново на основном экземпляре', async () => {
        const parallel = deferred<KpiTasksOverdueCounts>();
        const inline = jest.fn(() => Promise.resolve(counts('inline')));
        const flight = new KpiTasksOverdueFlight({
            parallel: () => parallel.promise,
            inline,
        });

        const fromStore = flight.start();
        fromStore.catch(() => undefined);
        const fromBitrix = flight.get();
        parallel.reject(new Error('QUERY_LIMIT_EXCEEDED'));

        await expect(fromBitrix).resolves.toEqual(counts('inline'));
        expect(inline).toHaveBeenCalledTimes(1);
    });

    it('путь Битрикса взял идущее чтение, оно удалось — второй раз не читает', async () => {
        const parallel = deferred<KpiTasksOverdueCounts>();
        const inline = jest.fn(() => Promise.resolve(counts('inline')));
        const flight = new KpiTasksOverdueFlight({
            parallel: () => parallel.promise,
            inline,
        });

        void flight.start();
        const fromBitrix = flight.get();
        parallel.resolve(counts('parallel'));

        await expect(fromBitrix).resolves.toEqual(counts('parallel'));
        expect(inline).not.toHaveBeenCalled();
    });

    it('чтения не было — путь Битрикса читает сам, как на проде', async () => {
        const inline = jest.fn(() => Promise.resolve(counts('inline')));
        const flight = new KpiTasksOverdueFlight({
            parallel: () => Promise.resolve(counts('parallel')),
            inline,
        });

        await expect(flight.get()).resolves.toEqual(counts('inline'));
        expect(inline).toHaveBeenCalledTimes(1);
    });
});
