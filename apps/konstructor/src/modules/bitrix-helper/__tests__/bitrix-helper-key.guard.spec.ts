import { ExecutionContext, ForbiddenException, Logger } from '@nestjs/common';
import {
    APRIL_INTERNAL_API_KEY_ENV,
    APRIL_INTERNAL_GUARD_MODE_ENV,
    APRIL_INTERNAL_KEY_HEADER,
    INTERNAL_KEY_REPORT_MARKER,
    type InternalKeyRejectReason,
} from '@lib/core/internal-key';
import {
    BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE,
    BITRIX_HELPER_KEY_REJECT_MARKER,
} from '../guards/bitrix-helper-key.const';
import {
    BitrixHelperKeyGuard,
    markRejected,
} from '../guards/bitrix-helper-key.guard';

const KEY = 'helper-key-0123456789abcdef';
const SENT_KEY = 'подобранный-ключ-42';
const BODY_SECRET = 'секрет-из-bxData';
const ROUTE = '/api/helper/bitrix/method';

type Headers = Record<string, string | string[] | undefined>;

/** Причина отказа, ключ на сервере, заголовки запроса. */
const REJECTIONS: [InternalKeyRejectReason, string | undefined, Headers][] = [
    [
        'key_not_configured',
        undefined,
        { [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY },
    ],
    ['missing_key', KEY, {}],
    ['invalid_key', KEY, { [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY }],
];

const contextWith = (headers: Headers): ExecutionContext => {
    const request = {
        method: 'POST',
        path: ROUTE,
        route: { path: ROUTE },
        ip: '10.0.0.7',
        headers: { 'user-agent': 'jest-agent', ...headers },
        body: {
            domain: 'gsr.bitrix24.ru',
            method: 'crm.deal.delete',
            bxData: { id: 1, note: BODY_SECRET },
        },
    };
    return {
        switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
};

const setEnv = (mode: string | undefined, key: string | undefined): void => {
    if (mode === undefined) delete process.env[APRIL_INTERNAL_GUARD_MODE_ENV];
    else process.env[APRIL_INTERNAL_GUARD_MODE_ENV] = mode;
    if (key === undefined) delete process.env[APRIL_INTERNAL_API_KEY_ENV];
    else process.env[APRIL_INTERNAL_API_KEY_ENV] = key;
};

/** Отказ guard'а: само исключение, чтобы сравнить ответ между причинами. */
const rejectionOf = (
    guard: BitrixHelperKeyGuard,
    headers: Headers,
): ForbiddenException => {
    try {
        guard.canActivate(contextWith(headers));
    } catch (error) {
        if (error instanceof ForbiddenException) return error;
        throw error;
    }
    throw new Error('guard пропустил запрос, ожидался отказ');
};

describe('BitrixHelperKeyGuard', () => {
    const savedMode = process.env[APRIL_INTERNAL_GUARD_MODE_ENV];
    const savedKey = process.env[APRIL_INTERNAL_API_KEY_ENV];
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => {
        warn.mockRestore();
        setEnv(savedMode, savedKey);
    });

    const allowed = (headers: Headers): boolean =>
        new BitrixHelperKeyGuard().canActivate(contextWith(headers));

    const logLines = (): string[] =>
        (warn.mock.calls as unknown[][]).map(call => String(call[0]));

    describe('проверка ключа', () => {
        it('ключ на сервере не задан — отказ даже с заголовком', () => {
            setEnv('enforce', undefined);
            expect(() => allowed({ [APRIL_INTERNAL_KEY_HEADER]: KEY })).toThrow(
                ForbiddenException,
            );
        });

        it('ключ на сервере из одних пробелов — не ключ: отказ', () => {
            setEnv('enforce', '   ');
            expect(() =>
                allowed({ [APRIL_INTERNAL_KEY_HEADER]: '   ' }),
            ).toThrow(ForbiddenException);
        });

        it('нет заголовка — отказ', () => {
            setEnv('enforce', KEY);
            expect(() => allowed({})).toThrow(ForbiddenException);
        });

        it('пустой заголовок — отказ', () => {
            setEnv('enforce', KEY);
            expect(() => allowed({ [APRIL_INTERNAL_KEY_HEADER]: '' })).toThrow(
                ForbiddenException,
            );
        });

        it('неверный ключ (и верный с хвостом) — отказ', () => {
            setEnv('enforce', KEY);
            expect(() =>
                allowed({ [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY }),
            ).toThrow(ForbiddenException);
            expect(() =>
                allowed({ [APRIL_INTERNAL_KEY_HEADER]: `${KEY}x` }),
            ).toThrow(ForbiddenException);
        });

        it('верный ключ — пропуск, журнал молчит', () => {
            setEnv('enforce', KEY);
            expect(allowed({ [APRIL_INTERNAL_KEY_HEADER]: KEY })).toBe(true);
            expect(logLines()).toEqual([]);
        });

        it('заголовок массивом: проверяется первое значение', () => {
            setEnv('enforce', KEY);
            expect(
                allowed({ [APRIL_INTERNAL_KEY_HEADER]: [KEY, SENT_KEY] }),
            ).toBe(true);
            expect(() =>
                allowed({ [APRIL_INTERNAL_KEY_HEADER]: [SENT_KEY, KEY] }),
            ).toThrow(ForbiddenException);
            expect(() => allowed({ [APRIL_INTERNAL_KEY_HEADER]: [] })).toThrow(
                ForbiddenException,
            );
        });

        it('ключ читается на каждый запрос: смена ключа действует без пересоздания guard', () => {
            setEnv('enforce', KEY);
            const guard = new BitrixHelperKeyGuard();
            process.env[APRIL_INTERNAL_API_KEY_ENV] = 'новый-ключ';
            expect(() =>
                guard.canActivate(
                    contextWith({ [APRIL_INTERNAL_KEY_HEADER]: KEY }),
                ),
            ).toThrow(ForbiddenException);
        });
    });

    describe('APRIL_INTERNAL_GUARD_MODE ничего не открывает', () => {
        it.each([['off'], ['report'], ['enforce'], ['не-режим'], [undefined]])(
            'режим %s: без ключа и с неверным ключом — отказ, с верным — пропуск',
            mode => {
                setEnv(mode, KEY);
                expect(() => allowed({})).toThrow(ForbiddenException);
                expect(() =>
                    allowed({ [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY }),
                ).toThrow(ForbiddenException);
                expect(allowed({ [APRIL_INTERNAL_KEY_HEADER]: KEY })).toBe(
                    true,
                );
            },
        );

        it.each([['off'], ['report']])(
            'режим %s, ключ на сервере не задан — отказ всем',
            mode => {
                setEnv(mode, undefined);
                expect(() =>
                    allowed({ [APRIL_INTERNAL_KEY_HEADER]: KEY }),
                ).toThrow(ForbiddenException);
            },
        );
    });

    describe('отказ', () => {
        it('один и тот же ответ на все три причины', () => {
            setEnv('enforce', KEY);
            const missing = rejectionOf(new BitrixHelperKeyGuard(), {});
            const invalid = rejectionOf(new BitrixHelperKeyGuard(), {
                [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY,
            });
            setEnv('enforce', undefined);
            const notConfigured = rejectionOf(new BitrixHelperKeyGuard(), {
                [APRIL_INTERNAL_KEY_HEADER]: KEY,
            });

            expect(missing.message).toBe(BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE);
            expect(invalid.getResponse()).toEqual(missing.getResponse());
            expect(notConfigured.getResponse()).toEqual(missing.getResponse());
        });

        it.each(REJECTIONS)(
            '%s: в журнале причина, маршрут, IP, домен и user-agent — без ключей и тела',
            (reason, serverKey, headers) => {
                setEnv('report', serverKey);
                rejectionOf(new BitrixHelperKeyGuard(), headers);

                const lines = logLines();
                expect(lines).toHaveLength(1);
                const [line] = lines;
                expect(line.startsWith(BITRIX_HELPER_KEY_REJECT_MARKER)).toBe(
                    true,
                );
                expect(line).not.toContain(INTERNAL_KEY_REPORT_MARKER);
                expect(line).toContain(`(${reason})`);
                expect(line).toContain(`POST ${ROUTE}`);
                expect(line).toContain('ip=10.0.0.7');
                expect(line).toContain('domain=gsr.bitrix24.ru');
                expect(line).toContain('ua="jest-agent"');
                expect(line).not.toContain(SENT_KEY);
                expect(line).not.toContain(KEY);
                expect(line).not.toContain(BODY_SECRET);
                expect(line).not.toContain('crm.deal.delete');
            },
        );

        it('не чаще строки в минуту на маршрут: второй отказ подряд только считается', () => {
            setEnv('enforce', KEY);
            const guard = new BitrixHelperKeyGuard();
            rejectionOf(guard, {});
            rejectionOf(guard, { [APRIL_INTERNAL_KEY_HEADER]: SENT_KEY });
            expect(logLines()).toHaveLength(1);
        });
    });
});

describe('markRejected', () => {
    it('метку report заменяет на метку отказа, остальное не трогает', () => {
        const tail = ': служебная ручка вызвана без заголовка ключа';
        expect(markRejected(`${INTERNAL_KEY_REPORT_MARKER}${tail}`)).toBe(
            `${BITRIX_HELPER_KEY_REJECT_MARKER}${tail}`,
        );
    });

    it('строка без метки report — метка отказа дописывается в начало', () => {
        expect(markRejected('другой формат')).toBe(
            `${BITRIX_HELPER_KEY_REJECT_MARKER}: другой формат`,
        );
    });
});
