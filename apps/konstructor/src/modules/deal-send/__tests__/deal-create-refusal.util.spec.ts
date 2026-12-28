import { dealCreateRefusalOf } from '../lib/deal-create-refusal.util';
import { bitrixError, lostAnswer } from './deal-send.fixtures';

describe('dealCreateRefusalOf: есть ли сделка после ошибки', () => {
    it.each([
        ['ошибка в полях', bitrixError(400, 'ERROR_CORE'), 'rejected'],
        ['нет прав', bitrixError(403, 'ACCESS_DENIED'), 'rejected'],
        [
            'лимит запросов приходит с 503',
            bitrixError(503, 'QUERY_LIMIT_EXCEEDED'),
            'busy',
        ],
        [
            'лимит времени метода',
            bitrixError(429, 'OPERATION_TIME_LIMIT'),
            'busy',
        ],
        ['сбой сервера', bitrixError(500, 'INTERNAL_SERVER_ERROR'), null],
        ['таймаут', lostAnswer(), null],
        ['без текста', undefined, null],
    ])('%s', (_name, error, expected) => {
        expect(dealCreateRefusalOf(error)).toBe(expected);
    });
});
