import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import { KpiTasksCounter } from '../use-cases/kpi-tasks.counter';

/**
 * Счётчик задач по сотрудникам: total команды со `start: 0`; без total —
 * число строк ответа; дубли сотрудников — одна команда; пропавшая
 * команда — исключение.
 */

const KEY = (userId: string) => `tasks_count_user_${userId}`;

function createCounter(chunk: {
    result: Record<string, unknown>;
    result_total: Record<string, unknown>;
}) {
    const getList = jest.fn<
        void,
        [
            string,
            Record<string, unknown>,
            string[],
            Record<string, string>,
            number,
        ]
    >();
    const callBatchWithConcurrency = jest.fn(() =>
        Promise.resolve([
            { ...chunk, result_error: {} },
        ] as unknown as IBitrixBatchResponseResult[]),
    );
    const counter = new KpiTasksCounter({
        batch: { task: { getList } },
        api: { callBatchWithConcurrency },
    });
    return { counter, getList, callBatchWithConcurrency };
}

const query = (ids: string[]) => ({
    domain: 'a.bitrix24.ru',
    departament: ids.map(ID => ({ ID, NAME: '', LAST_NAME: '' })),
    groupId: 89,
    deadlineTo: '2026-12-18T08:38:00.000Z',
    openOnly: true,
});

describe('KpiTasksCounter', () => {
    it('total команды; без total — число строк ответа; дубли — одна команда; strict-батч', async () => {
        const { counter, getList, callBatchWithConcurrency } = createCounter({
            result: {
                [KEY('1')]: { tasks: [{ id: '1' }] },
                [KEY('2')]: { tasks: [{ id: '5' }, { id: '6' }] },
                [KEY('3')]: { tasks: [] },
            },
            result_total: { [KEY('1')]: 584 },
        });

        const counts = await counter.count(query(['1', '2', '2', '3']), 'тест');

        expect(counts).toEqual(
            new Map([
                ['1', 584],
                ['2', 2],
                ['3', 0],
            ]),
        );
        expect(getList).toHaveBeenCalledTimes(3);
        expect(callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
    });

    it('пропавшая команда — исключение с её ключом', async () => {
        const { counter } = createCounter({
            result: { [KEY('1')]: { tasks: [] } },
            result_total: {},
        });

        await expect(counter.count(query(['1', '2']), 'тест')).rejects.toThrow(
            KEY('2'),
        );
    });

    it('полная страница (50) без total — число неизвестно: IncompleteBatchError, не тихие 50', async () => {
        const { counter } = createCounter({
            result: {
                [KEY('1')]: {
                    tasks: Array.from({ length: 50 }, (_, index) => ({
                        id: String(index + 1),
                    })),
                },
            },
            result_total: {},
        });

        await expect(
            counter.count(query(['1']), 'тест'),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
    });
});
