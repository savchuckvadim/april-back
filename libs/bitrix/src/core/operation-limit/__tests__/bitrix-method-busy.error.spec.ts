import { AxiosError } from 'axios';
import {
    isBitrixOperationTimeLimit,
    readBitrixErrorBody,
} from '../../base/bitrix-response.util';
import {
    BitrixMethodBusyError,
    bitrixMethodBusyText,
} from '../bitrix-method-busy.error';

/** 23.12.2026 07:15 UTC = 10:15 МСК. */
const RESET_AT = Date.UTC(2026, 11, 23, 7, 15, 20);

const operationLimitError = () =>
    Object.assign(new Error('Request failed with status code 429'), {
        code: 'ERR_BAD_REQUEST',
        response: {
            status: 429,
            data: {
                error: 'OPERATION_TIME_LIMIT',
                error_description:
                    'Method is blocked due to operation time limit.',
            },
        },
    });

describe('BitrixMethodBusyError — метод Битрикса закрыт по лимиту времени', () => {
    it('текст для людей: время сброса по Москве, без кодов', () => {
        expect(bitrixMethodBusyText(RESET_AT)).toBe(
            'Метод Битрикса занят до 10:15 МСК — повторите позже',
        );
    });

    it('сброс неизвестен — без времени', () => {
        expect(bitrixMethodBusyText(null)).toBe(
            'Метод Битрикса временно занят — повторите позже',
        );
    });

    it('ошибка axios с ответом исходной: статус и код Битрикса читаются как раньше', () => {
        const source = operationLimitError();
        const error = new BitrixMethodBusyError(
            'crm.item.list',
            RESET_AT,
            source,
        );

        expect(error).toBeInstanceOf(AxiosError);
        expect(error.message).toBe(
            'Метод Битрикса занят до 10:15 МСК — повторите позже',
        );
        expect(error.status).toBe(429);
        expect(error.code).toBe('ERR_BAD_REQUEST');
        expect(readBitrixErrorBody(error)).toEqual({
            status: 429,
            code: 'OPERATION_TIME_LIMIT',
            description: 'Method is blocked due to operation time limit.',
        });
        expect(isBitrixOperationTimeLimit(error)).toBe(true);
        expect(error.method).toBe('crm.item.list');
        expect(error.resetAt).toBe(RESET_AT);
        expect(error.cause).toBe(source);
        expect(error.name).toBe('BitrixMethodBusyError');
    });

    it('исходная — не объект: ошибка без ответа, но с текстом', () => {
        const error = new BitrixMethodBusyError('batch', null, 'строка');

        expect(error.response).toBeUndefined();
        expect(error.cause).toBeUndefined();
        expect(error.message).toBe(
            'Метод Битрикса временно занят — повторите позже',
        );
    });
});
