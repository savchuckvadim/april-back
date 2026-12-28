import { BitrixService } from '@/modules/bitrix';
import {
    BatchCommand,
    readBatchOutcome,
    readStrictBatch,
    sendIndependentBatch,
    sendStrictBatch,
} from '../strict-batch';

const SQL_ERROR = {
    error: 'ERROR_CORE',
    error_description: 'SQL query error!',
};
const METHOD_BUSY = {
    error: 'OPERATION_TIME_LIMIT',
    error_description: 'Method is blocked due to operation time limit',
};

/** Поддельная отправка: каждый вызов забирает накопленные команды. */
const fakeBitrix = (reply: (cmds: string[]) => unknown) => {
    const queued: string[] = [];
    const sent: string[][] = [];
    const callBatchWithConcurrency = jest.fn(() => {
        const cmds = queued.splice(0);
        sent.push(cmds);
        return Promise.resolve([reply(cmds)]);
    });
    const command = (cmd: string): BatchCommand => ({
        cmd,
        queue: () => queued.push(cmd),
    });
    return {
        bitrix: {
            api: { callBatchWithConcurrency },
        } as unknown as BitrixService,
        callBatchWithConcurrency,
        command,
        sent,
    };
};

describe('ответ пачки команд Битрикса', () => {
    it('пустой массив ошибок — ошибок нет', () => {
        const outcome = readBatchOutcome([
            { result: { add_1: 15, add_2: 16 }, result_error: [] },
        ]);
        expect([...outcome.results]).toEqual([
            ['add_1', 15],
            ['add_2', 16],
        ]);
        expect(outcome.failures).toEqual([]);
        expect(outcome.rolledBack).toEqual([]);
    });

    it('ошибки команд собираются со всех частей пачки', () => {
        const outcome = readBatchOutcome([
            {
                result: { add_1: 15 },
                result_error: {
                    add_2: {
                        error: 'ERROR_ELEMENT_ALREADY_EXISTS',
                        error_description: 'Element already exists',
                    },
                },
            },
            {
                result: { add_3: 17 },
                result_error: {
                    add_4: { error: 'ACCESS_DENIED', error_description: '' },
                },
            },
        ]);
        expect([...outcome.results.keys()]).toEqual(['add_1', 'add_3']);
        expect(outcome.failures).toEqual([
            {
                cmd: 'add_2',
                code: 'ERROR_ELEMENT_ALREADY_EXISTS',
                text: 'ERROR_ELEMENT_ALREADY_EXISTS: Element already exists',
            },
            { cmd: 'add_4', code: 'ACCESS_DENIED', text: 'ACCESS_DENIED' },
        ]);
        expect(outcome.rolledBack).toEqual([]);
    });

    it('ошибка базы отменяет записи своей части пачки, чужие целы', () => {
        const outcome = readBatchOutcome([
            { result: { add_1: 15 }, result_error: [] },
            { result: { add_2: 16 }, result_error: { upd_1: SQL_ERROR } },
        ]);
        expect([...outcome.results.keys()]).toEqual(['add_1']);
        expect(outcome.rolledBack).toEqual(['add_2']);
        expect(outcome.failures.map(failure => failure.cmd)).toEqual(['upd_1']);
    });
});

describe('отправка пачки', () => {
    it('идёт в строгом режиме: недошедшая часть бросает ошибку', async () => {
        const { bitrix, callBatchWithConcurrency } = fakeBitrix(() => ({
            result: { a: 1 },
            result_error: [],
        }));
        const outcome = await sendStrictBatch(bitrix);
        expect(outcome.results.get('a')).toBe(1);
        expect(callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });

        callBatchWithConcurrency.mockRejectedValueOnce(
            new Error('Батч-чанк не выполнен'),
        );
        await expect(sendStrictBatch(bitrix)).rejects.toThrow('не выполнен');
    });

    it('независимые записи без отката уходят одной пачкой', async () => {
        const { bitrix, command, sent } = fakeBitrix(cmds => ({
            result: Object.fromEntries(cmds.map(cmd => [cmd, 1])),
            result_error: [],
        }));
        const outcome = await sendIndependentBatch(bitrix, [
            command('a'),
            command('b'),
        ]);
        expect(sent).toEqual([['a', 'b']]);
        expect([...outcome.results.keys()]).toEqual(['a', 'b']);
    });

    it('отменённые из-за соседа записи повторяются по одной', async () => {
        const { bitrix, command, sent } = fakeBitrix(cmds => ({
            result: Object.fromEntries(
                cmds.filter(cmd => cmd !== 'bad').map(cmd => [cmd, 1]),
            ),
            result_error: cmds.includes('bad') ? { bad: SQL_ERROR } : [],
        }));
        const outcome = await sendIndependentBatch(bitrix, [
            command('a'),
            command('bad'),
            command('c'),
        ]);
        expect(sent).toEqual([['a', 'bad', 'c'], ['a'], ['c']]);
        expect([...outcome.results.keys()]).toEqual(['a', 'c']);
        expect(outcome.failures.map(failure => failure.cmd)).toEqual(['bad']);
    });

    it('отказ занятого метода — ещё одна отправка, без второго отказа в ответе', async () => {
        let isBusy = true;
        const { bitrix, command, sent } = fakeBitrix(cmds => {
            const refused = isBusy ? cmds.filter(cmd => cmd !== 'a') : [];
            isBusy = false;
            return {
                result: Object.fromEntries(
                    cmds
                        .filter(cmd => !refused.includes(cmd))
                        .map(cmd => [cmd, 1]),
                ),
                result_error: Object.fromEntries(
                    refused.map(cmd => [cmd, METHOD_BUSY]),
                ),
            };
        });
        const outcome = await sendIndependentBatch(bitrix, [
            command('a'),
            command('b'),
            command('c'),
        ]);
        expect(sent).toEqual([['a', 'b', 'c'], ['b'], ['c']]);
        expect([...outcome.results.keys()]).toEqual(['a', 'b', 'c']);
        expect(outcome.failures).toEqual([]);
    });

    it('метод так и не освободился — отказ виден, третьей попытки нет', async () => {
        const { bitrix, command, sent } = fakeBitrix(cmds => ({
            result: {},
            result_error: Object.fromEntries(
                cmds.map(cmd => [cmd, METHOD_BUSY]),
            ),
        }));
        const outcome = await sendIndependentBatch(bitrix, [command('a')]);
        expect(sent).toEqual([['a'], ['a']]);
        expect(outcome.failures).toHaveLength(1);
        expect(outcome.failures[0].text).toContain('OPERATION_TIME_LIMIT');
    });

    it('без команд в Битрикс ничего не уходит', async () => {
        const { bitrix, callBatchWithConcurrency } = fakeBitrix(() => ({}));
        const outcome = await sendIndependentBatch(bitrix, []);
        expect(outcome.results.size).toBe(0);
        expect(callBatchWithConcurrency).not.toHaveBeenCalled();
    });
});

describe('чтение пачкой', () => {
    it('ответы — по ключам команд', async () => {
        const { bitrix } = fakeBitrix(() => ({
            result: { company: { ID: '10' } },
            result_error: [],
        }));
        const answers = await readStrictBatch(bitrix);
        expect(answers.get('company')).toEqual({ ID: '10' });
    });

    it('не прочитана хоть одна команда — исключение с её именем', async () => {
        const { bitrix } = fakeBitrix(() => ({
            result: { company: { ID: '10' } },
            result_error: { tasks: METHOD_BUSY },
        }));
        await expect(readStrictBatch(bitrix)).rejects.toThrow(
            'Битрикс не отдал данные: tasks — OPERATION_TIME_LIMIT',
        );
    });
});
