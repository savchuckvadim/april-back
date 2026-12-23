import {
    bitrixErrorText,
    isBitrixConnectionReset,
    isBitrixAccessDenied,
    isBitrixNotFound,
    isBitrixOperationTimeLimit,
    isBitrixOperationTimeLimitCommand,
    isBitrixQueryLimitExceeded,
    isBitrixTimeout,
    readBitrixMaxOperating,
    readBitrixOperatingResetAt,
    readBitrixTime,
} from '../bitrix-response.util';

describe('разбор ответов Битрикса', () => {
    describe('isBitrixAccessDenied', () => {
        it('ошибка axios: отказ в теле ответа, в сообщении только статус', () => {
            expect(
                isBitrixAccessDenied({
                    message: 'Request failed with status code 403',
                    response: {
                        data: {
                            error: 'ACCESS_DENIED',
                            error_description: 'Access denied',
                        },
                    },
                }),
            ).toBe(true);
        });

        it('только описание, без кода; русский текст; строковое тело', () => {
            expect(
                isBitrixAccessDenied({
                    response: {
                        data: {
                            error: '',
                            error_description: 'Access denied.',
                        },
                    },
                }),
            ).toBe(true);
            expect(
                isBitrixAccessDenied({
                    response: {
                        data: '{"error_description":"Недостаточно прав"}',
                    },
                }),
            ).toBe(true);
            expect(isBitrixAccessDenied(new Error('Access denied'))).toBe(true);
        });

        it('прочие ошибки — не отказ в правах', () => {
            expect(
                isBitrixAccessDenied({
                    message: 'Request failed with status code 400',
                    response: { data: { error: 'NOT_FOUND' } },
                }),
            ).toBe(false);
            expect(isBitrixAccessDenied(null)).toBe(false);
            expect(isBitrixAccessDenied(undefined)).toBe(false);
        });
    });

    describe('isBitrixNotFound', () => {
        it('crm.deal.get удалённой сделки: «Not found» в теле ответа', () => {
            expect(
                isBitrixNotFound({
                    message: 'Request failed with status code 400',
                    response: {
                        data: { error: '', error_description: 'Not found' },
                    },
                }),
            ).toBe(true);
        });

        it('сеть, права и отсутствие метода — не «не найдено»', () => {
            expect(
                isBitrixNotFound({
                    message: 'getaddrinfo ENOTFOUND example.bitrix24.ru',
                }),
            ).toBe(false);
            expect(
                isBitrixNotFound({
                    response: { data: { error: 'ERROR_METHOD_NOT_FOUND' } },
                }),
            ).toBe(false);
            expect(
                isBitrixNotFound({
                    response: { data: { error_description: 'Access denied' } },
                }),
            ).toBe(false);
            expect(isBitrixNotFound(null)).toBe(false);
        });
    });

    describe('isBitrixTimeout', () => {
        it.each(['ECONNABORTED', 'ETIMEDOUT'])('код %s — таймаут', code => {
            expect(isBitrixTimeout({ code })).toBe(true);
        });

        it('сообщение axios про timeout — таймаут', () => {
            expect(
                isBitrixTimeout({ message: 'timeout of 20000ms exceeded' }),
            ).toBe(true);
        });

        it('прочие ошибки и пустые значения — не таймаут', () => {
            expect(isBitrixTimeout({ code: 'ECONNRESET' })).toBe(false);
            expect(isBitrixTimeout(null)).toBe(false);
            expect(isBitrixTimeout(undefined)).toBe(false);
        });
    });

    describe('isBitrixConnectionReset', () => {
        it('ECONNRESET и «socket hang up» — обрыв соединения', () => {
            expect(
                isBitrixConnectionReset(
                    Object.assign(new Error('read ECONNRESET'), {
                        code: 'ECONNRESET',
                    }),
                ),
            ).toBe(true);
            expect(isBitrixConnectionReset(new Error('socket hang up'))).toBe(
                true,
            );
        });

        it('ответ Битрикса (есть response), таймаут и пустые значения — не обрыв', () => {
            expect(
                isBitrixConnectionReset({
                    message: 'Request failed with status code 500',
                    response: { status: 500 },
                }),
            ).toBe(false);
            expect(
                isBitrixConnectionReset(
                    Object.assign(new Error('timeout of 30000ms exceeded'), {
                        code: 'ECONNABORTED',
                    }),
                ),
            ).toBe(false);
            expect(isBitrixConnectionReset(null)).toBe(false);
            expect(isBitrixConnectionReset(undefined)).toBe(false);
        });
    });

    describe('isBitrixQueryLimitExceeded', () => {
        it('JSON-ответ с кодом лимита', () => {
            expect(
                isBitrixQueryLimitExceeded({
                    response: { data: { error: 'QUERY_LIMIT_EXCEEDED' } },
                }),
            ).toBe(true);
        });

        it('строковый ответ с кодом лимита', () => {
            expect(
                isBitrixQueryLimitExceeded({
                    response: { data: '{"error":"QUERY_LIMIT_EXCEEDED"}' },
                }),
            ).toBe(true);
        });

        it('другая ошибка или ответа нет — не лимит', () => {
            expect(
                isBitrixQueryLimitExceeded({
                    response: { data: { error: 'ACCESS_DENIED' } },
                }),
            ).toBe(false);
            expect(isBitrixQueryLimitExceeded({})).toBe(false);
        });
    });

    // Документация Битрикса: «Error Codes», «REST API Limits».
    describe('OPERATION_TIME_LIMIT', () => {
        it('одиночный вызов: HTTP 429 с кодом в теле', () => {
            expect(
                isBitrixOperationTimeLimit({
                    message: 'Request failed with status code 429',
                    response: {
                        status: 429,
                        data: {
                            error: 'OPERATION_TIME_LIMIT',
                            error_description:
                                'Method is blocked due to operation time limit.',
                        },
                    },
                }),
            ).toBe(true);
        });

        it('лимит запросов, другая ошибка, нет ответа — не лимит времени', () => {
            expect(
                isBitrixOperationTimeLimit({
                    response: {
                        status: 503,
                        data: { error: 'QUERY_LIMIT_EXCEEDED' },
                    },
                }),
            ).toBe(false);
            expect(isBitrixOperationTimeLimit({})).toBe(false);
            expect(isBitrixOperationTimeLimit(null)).toBe(false);
        });

        it('ошибка команды пачки (result_error[ключ])', () => {
            expect(
                isBitrixOperationTimeLimitCommand({
                    error: 'OPERATION_TIME_LIMIT',
                    error_description: '…',
                }),
            ).toBe(true);
            expect(
                isBitrixOperationTimeLimitCommand({
                    error: '',
                    error_description: 'Not found',
                }),
            ).toBe(false);
            expect(isBitrixOperationTimeLimitCommand(undefined)).toBe(false);
        });

        it('time.operating_reset_at — unix-секунды в миллисекунды; нет, ноль, мусор — null', () => {
            expect(
                readBitrixOperatingResetAt({
                    time: { operating_reset_at: 1778747792 },
                }),
            ).toBe(1778747792000);
            expect(readBitrixOperatingResetAt({ time: {} })).toBeNull();
            expect(
                readBitrixOperatingResetAt({
                    time: { operating_reset_at: 0 },
                }),
            ).toBeNull();
            expect(
                readBitrixOperatingResetAt({
                    time: { operating_reset_at: 'n/a' },
                }),
            ).toBeNull();
            expect(readBitrixOperatingResetAt(null)).toBeNull();
        });
    });

    describe('readBitrixTime', () => {
        it('читает processing и operating, округляя до сотых', () => {
            const body = { time: { processing: 3.14159, operating: 12.345 } };
            expect(readBitrixTime(body, 'processing')).toBe(3.14);
            expect(readBitrixTime(body, 'operating')).toBe(12.35);
        });

        it('нет поля, ноль, не число, нет тела — null', () => {
            expect(readBitrixTime({ time: {} }, 'processing')).toBeNull();
            expect(
                readBitrixTime({ time: { operating: 0 } }, 'operating'),
            ).toBeNull();
            expect(
                readBitrixTime({ time: { processing: 'n/a' } }, 'processing'),
            ).toBeNull();
            expect(readBitrixTime('ok', 'processing')).toBeNull();
            expect(readBitrixTime(null, 'operating')).toBeNull();
        });
    });

    /* Установщик стадий показывал «Request failed with status code 400» (gsr 12.11.2026). */
    describe('bitrixErrorText', () => {
        const axiosError = (data: unknown) => ({
            message: 'Request failed with status code 400',
            response: { data },
        });

        it('код и описание из тела ответа', () => {
            expect(
                bitrixErrorText(
                    axiosError({
                        error: 'ERROR_CORE',
                        error_description:
                            'Указанный идентификатор статуса, уже существует.',
                    }),
                ),
            ).toBe(
                'ERROR_CORE: Указанный идентификатор статуса, уже существует.',
            );
        });

        it('пустой код — только описание', () => {
            expect(
                bitrixErrorText(
                    axiosError({
                        error: '',
                        error_description: 'Error on creating status.',
                    }),
                ),
            ).toBe('Error on creating status.');
        });

        it('тела нет — сообщение ошибки', () => {
            expect(bitrixErrorText(new Error('socket hang up'))).toBe(
                'socket hang up',
            );
        });
    });

    describe('readBitrixMaxOperating', () => {
        it('batch: максимум по командам, а не верхний operating', () => {
            const body = {
                result: {
                    result_time: {
                        a: { operating: 12.5 },
                        b: { operating: 237 },
                        c: { operating: 0 },
                    },
                },
                time: { operating: 133 },
            };

            expect(readBitrixMaxOperating(body)).toBe(237);
        });

        it('нет времени по командам: верхний time.operating', () => {
            expect(
                readBitrixMaxOperating({
                    result: { result: {} },
                    time: { operating: 174 },
                }),
            ).toBe(174);
            expect(
                readBitrixMaxOperating({ result: [], time: { operating: 9 } }),
            ).toBe(9);
        });

        it('по командам нули или мусор: верхний time.operating', () => {
            expect(
                readBitrixMaxOperating({
                    result: { result_time: { a: { operating: 0 }, b: null } },
                    time: { operating: 50 },
                }),
            ).toBe(50);
        });

        it('ничего нет — null', () => {
            expect(readBitrixMaxOperating(null)).toBeNull();
            expect(readBitrixMaxOperating({ result: {} })).toBeNull();
        });
    });
});
