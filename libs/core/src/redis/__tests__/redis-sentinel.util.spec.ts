import {
    REDIS_SENTINEL_DEFAULT_PORT,
    parseRedisSentinels,
    reconnectOnReadonly,
} from '../redis-sentinel.util';

describe('parseRedisSentinels', () => {
    it('разбирает список host:port через запятую, пробелы не мешают', () => {
        expect(
            parseRedisSentinels(
                '10.10.0.1:26379, 10.10.0.2:26380 ,10.10.0.3:26379',
            ),
        ).toEqual([
            { host: '10.10.0.1', port: 26379 },
            { host: '10.10.0.2', port: 26380 },
            { host: '10.10.0.3', port: 26379 },
        ]);
    });

    it('без порта — порт Sentinel по умолчанию', () => {
        expect(parseRedisSentinels('sentinel1')).toEqual([
            { host: 'sentinel1', port: REDIS_SENTINEL_DEFAULT_PORT },
        ]);
    });

    it('пусто, пробелы или лишние запятые — пустой список (режим выключен)', () => {
        expect(parseRedisSentinels(undefined)).toEqual([]);
        expect(parseRedisSentinels('')).toEqual([]);
        expect(parseRedisSentinels('  ,  ')).toEqual([]);
    });

    it.each([
        ['10.10.0.1:abc'],
        [':26379'],
        ['10.10.0.1:0'],
        ['10.10.0.1:70000'],
        ['10.10.0.1:26379:1'],
        ['10.10.0.1:26379,10.10.0.2:'],
    ])(
        'неверный адрес «%s» — ошибка при старте, а не тихая работа без Redis',
        raw => {
            expect(() => parseRedisSentinels(raw)).toThrow(/REDIS_SENTINELS/);
        },
    );
});

describe('reconnectOnReadonly', () => {
    it('READONLY (запись пришла на понижённый узел) — переподключиться и повторить', () => {
        expect(
            reconnectOnReadonly(
                new Error(
                    "READONLY You can't write against a read only replica.",
                ),
            ),
        ).toBe(2);
    });

    it('другие ошибки — без переподключения', () => {
        expect(
            reconnectOnReadonly(new Error('ERR wrong number of arguments')),
        ).toBe(false);
    });
});
