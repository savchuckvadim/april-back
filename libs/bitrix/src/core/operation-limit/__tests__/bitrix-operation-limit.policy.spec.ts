import type { BitrixCallContext } from '../../context/bitrix-call-context';
import { BitrixOperatingResetBook } from '../bitrix-operating-reset.book';
import {
    BitrixOperationLimitAttempt,
    BitrixOperationLimitPolicy,
} from '../bitrix-operation-limit.policy';
import {
    BITRIX_OPERATION_LIMIT_MAX_WAIT_MS,
    BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
} from '../bitrix-operation-limit.const';
import { BitrixMethodBusyError } from '../bitrix-method-busy.error';

/**
 * Лимит времени метода (OPERATION_TIME_LIMIT): человек — без повтора,
 * фон — одна пауза до известного сброса не дольше 10 минут (сброс
 * неизвестен, а отказ с 5xx — до границы минутной корзины), иначе отказ;
 * пачка повторяется, только если не выполнилась ни одна её команда.
 * Ожидание — на всех порталах (задача 13); от места фона зависит только
 * пачка, которую ждать нельзя: с ним — отказ, без него — ответ как есть.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = Date.UTC(2026, 11, 23, 7, 5, 0);
const SEC = 1_000;

const BACKGROUND: BitrixCallContext = {
    callClass: 'background',
    source: 'cron:test',
};
const AWAITED: BitrixCallContext = { ...BACKGROUND, awaitedByPerson: true };
const INTERACTIVE: BitrixCallContext = {
    callClass: 'interactive',
    source: 'GET /report',
};
/** Фон, который держит HTTP-соединение (ручка с @BackgroundCalls). */
const HTTP_HOOK: BitrixCallContext = {
    callClass: 'background',
    source: 'POST /event-sales-hook/pozvon',
    answersHttpRequest: true,
};

/** Место фона на портале: от него зависит только пачка, которую ждать нельзя. */
const SETTINGS: [string, boolean][] = [
    ['настройка выключена', false],
    ['настройка включена', true],
];

/** Попытка на портале без места фона (по умолчанию); `extra` — что поменять. */
const attemptOf = (
    context: BitrixCallContext,
    retriesLeft = 2,
    extra: Partial<BitrixOperationLimitAttempt> = {},
): BitrixOperationLimitAttempt => ({
    context,
    retriesLeft,
    waitedForReset: false,
    refuseBlockedBatch: false,
    ...extra,
});

const makePolicy = (now = NOW) => {
    const book = new BitrixOperatingResetBook();
    const warn = jest.fn();
    const policy = new BitrixOperationLimitPolicy(
        { domain: DOMAIN, logger: { warn } },
        book,
        () => now,
    );
    return { policy, book, warn };
};

const limitError = (time?: Record<string, unknown>, status = 429) => ({
    message: `Request failed with status code ${status}`,
    response: {
        status,
        data: {
            error: 'OPERATION_TIME_LIMIT',
            error_description: 'Method is blocked due to operation time limit.',
            ...(time ? { time } : {}),
        },
    },
});

const unixSec = (ms: number): number => ms / 1000;

const CMD = {
    cmd: {
        page_0: 'crm.item.list?entityTypeId=2&start=0',
        page_1: 'crm.item.list?entityTypeId=2&start=50',
    },
};
const COMMAND_LIMIT = {
    error: 'OPERATION_TIME_LIMIT',
    error_description: 'Method is blocked due to operation time limit.',
};
const batchBody = (
    resultError: Record<string, unknown> | unknown[],
    result: Record<string, unknown> = {},
) => ({ result: { result, result_error: resultError, result_time: [] } });
const allBlocked = () =>
    batchBody({ page_0: COMMAND_LIMIT, page_1: COMMAND_LIMIT });

describe('BitrixOperationLimitPolicy.onFailure — одиночный вызов', () => {
    it('не лимит времени — не наш сбой (null)', () => {
        const { policy } = makePolicy();
        const other = {
            response: { status: 503, data: { error: 'QUERY_LIMIT_EXCEEDED' } },
        };

        expect(
            policy.onFailure('crm.item.list', other, attemptOf(BACKGROUND, 2)),
        ).toBeNull();
    });

    it('человек (interactive) — без повтора, текст со временем сброса', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 600 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError(),
            attemptOf(INTERACTIVE, 1),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error).toBeInstanceOf(BitrixMethodBusyError);
        expect(decision?.error.message).toBe(
            'Метод Битрикса занят до 10:15 МСК — повторите позже',
        );
    });

    it.each<[string, BitrixCallContext, number | null]>([
        ['фон', { ...BACKGROUND, managerAction: true }, 61 * SEC],
        ['интерактив', { ...INTERACTIVE, managerAction: true }, 61 * SEC],
        ['держит HTTP', { ...HTTP_HOOK, managerAction: true }, null],
    ])(
        'действие менеджера (%s): ждёт сброса, если не держит HTTP',
        (_name, context, pauseMs) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

            const decision = policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(context, 1),
            );

            expect(decision?.pauseMs).toBe(pauseMs);
        },
    );

    it('фон, который ждёт человек (awaitedByPerson), — тоже без повтора', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(AWAITED, 2),
            )?.pauseMs,
        ).toBeNull();
    });

    it.each(SETTINGS)(
        'фон (%s): сброс из последнего удачного ответа (книга) — пауза до сброса с запасом',
        (_name, refuseBlockedBatch) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 90 * SEC);

            const decision = policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch }),
            );

            expect(decision?.pauseMs).toBe(
                90 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
            );
            expect(decision?.error.resetAt).toBe(NOW + 90 * SEC);
        },
    );

    it('фон: сброс в самом отказе главнее книги', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 300 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError({ operating_reset_at: unixSec(NOW + 30 * SEC) }),
            attemptOf(BACKGROUND, 2),
        );

        expect(decision?.error.resetAt).toBe(NOW + 30 * SEC);
    });

    it('фон: сброс в отказе уже прошёл — берётся книга', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 45 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError({ operating_reset_at: unixSec(NOW - 5 * SEC) }),
            attemptOf(BACKGROUND, 2),
        );

        expect(decision?.error.resetAt).toBe(NOW + 45 * SEC);
    });

    it('фон: отказ пришёл с 5xx — та же пауза до сброса, не лестница 5xx', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError(undefined, 503),
            attemptOf(BACKGROUND, 2),
        );

        expect(decision?.pauseMs).toBe(
            40 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
        );
        expect(decision?.error.response?.status).toBe(503);
    });

    it('фон: сброс неизвестен (HTTP 429) — отказ «повторите позже» без лестницы пауз', () => {
        const { policy } = makePolicy();

        const decision = policy.onFailure(
            'crm.item.list',
            limitError(),
            attemptOf(BACKGROUND, 2),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error.message).toBe(
            'Метод Битрикса временно занят — повторите позже',
        );
    });

    it.each([500, 502, 503, 504])(
        'фон: сброс неизвестен, отказ с HTTP %s — одна пауза до границы минутной корзины с запасом',
        status => {
            // 07:05:25 — до границы корзины 07:06:00 ровно 35 с.
            const { policy } = makePolicy(NOW + 25 * SEC);

            const decision = policy.onFailure(
                'crm.item.list',
                limitError(undefined, status),
                attemptOf(BACKGROUND, 2),
            );

            expect(decision?.pauseMs).toBe(
                35 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
            );
            // Для людей сброс по-прежнему неизвестен: «временно занят».
            expect(decision?.error.resetAt).toBeNull();
            expect(decision?.error.message).toBe(
                'Метод Битрикса временно занят — повторите позже',
            );
        },
    );

    it('фон: сброс неизвестен, 5xx ровно на границе корзины — ждём следующую, не ноль', () => {
        const { policy } = makePolicy(NOW);

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(undefined, 503),
                attemptOf(BACKGROUND, 2),
            )?.pauseMs,
        ).toBe(60 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS);
    });

    it.each<[string, BitrixCallContext, Partial<BitrixOperationLimitAttempt>]>([
        ['человек', INTERACTIVE, {}],
        ['фон, который ждёт человек', AWAITED, {}],
        ['фон держит HTTP-соединение', HTTP_HOOK, {}],
        ['фон уже ждал сброса', BACKGROUND, { waitedForReset: true }],
        ['фон без повторов', BACKGROUND, { retriesLeft: 0 }],
    ])('сброс неизвестен, 5xx: %s — без паузы', (_name, context, extra) => {
        const { policy } = makePolicy(NOW + 25 * SEC);

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(undefined, 503),
                attemptOf(context, 2, extra),
            )?.pauseMs,
        ).toBeNull();
    });

    it('фон: сброс дальше 10 минут — отказ', () => {
        const { policy, book } = makePolicy();
        book.remember(
            DOMAIN,
            'crm.item.list',
            NOW + BITRIX_OPERATION_LIMIT_MAX_WAIT_MS + 5 * SEC,
        );

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(BACKGROUND, 2),
            )?.pauseMs,
        ).toBeNull();
    });

    it('фон: повторов не осталось — отказ', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(BACKGROUND, 0),
            )?.pauseMs,
        ).toBeNull();
    });
});

describe('BitrixOperationLimitPolicy.onFailure — когда ждать нельзя', () => {
    it('вызов уже ждал сброса — вторая пауза не положена', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

        expect(
            policy.onFailure(
                'crm.item.list',
                limitError(),
                attemptOf(BACKGROUND, 2, { waitedForReset: true }),
            )?.pauseMs,
        ).toBeNull();
    });

    it.each(SETTINGS)(
        'фон держит HTTP-соединение (хук с @BackgroundCalls, %s) — без паузы',
        (_name, refuseBlockedBatch) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

            expect(
                policy.onFailure(
                    'crm.item.list',
                    limitError(),
                    attemptOf(HTTP_HOOK, 2, { refuseBlockedBatch }),
                )?.pauseMs,
            ).toBeNull();
        },
    );

    it.each<[string, BitrixCallContext]>([
        ['фон', BACKGROUND],
        ['человек', INTERACTIVE],
        ['фон, который ждёт человек', AWAITED],
        ['фон держит HTTP-соединение', HTTP_HOOK],
    ])(
        '%s: решение одиночного вызова от места фона не зависит',
        (_name, context) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);
            const decide = (refuseBlockedBatch: boolean) =>
                policy.onFailure(
                    'crm.item.list',
                    limitError(),
                    attemptOf(context, 2, { refuseBlockedBatch }),
                );

            const off = decide(false);
            const on = decide(true);

            expect(on?.pauseMs).toBe(off?.pauseMs);
            expect(on?.error.message).toBe(off?.error.message);
        },
    );
});

describe('BitrixOperationLimitPolicy.noteResponse — книга сбросов', () => {
    it('одиночный ответ: сброс метода запоминается', () => {
        const { policy, book } = makePolicy();

        policy.noteResponse(
            'crm.item.list',
            {},
            {
                result: [],
                time: {
                    operating: 3.3,
                    operating_reset_at: unixSec(NOW + 60 * SEC),
                },
            },
        );

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBe(
            NOW + 60 * SEC,
        );
    });

    it('пачка: сброс по методу каждой команды, внешний batch не учитывается', () => {
        const { policy, book } = makePolicy();
        const data = {
            cmd: {
                deals: 'crm.item.list?entityTypeId=2',
                tasks: 'tasks.task.list?filter[ID]=1',
            },
        };

        policy.noteResponse('batch', data, {
            result: {
                result: { deals: [], tasks: [] },
                result_error: [],
                result_time: {
                    deals: { operating_reset_at: unixSec(NOW + 10 * SEC) },
                    tasks: { operating_reset_at: unixSec(NOW + 20 * SEC) },
                },
            },
            time: { operating_reset_at: unixSec(NOW + 99 * SEC) },
        });

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBe(
            NOW + 10 * SEC,
        );
        expect(book.upcoming(DOMAIN, 'tasks.task.list', NOW)).toBe(
            NOW + 20 * SEC,
        );
        expect(book.upcoming(DOMAIN, 'batch', NOW)).toBeNull();
    });

    it('разбор ответа сломался — исключения нет, исход вызова не меняется (и с настройкой)', () => {
        const { policy, book } = makePolicy();
        const broken = Object.defineProperty({}, 'result', {
            get: () => {
                throw new Error('сломанный ответ');
            },
        });

        expect(() => policy.noteResponse('batch', CMD, broken)).not.toThrow();
        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                broken,
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch: true }),
            ),
        ).toBeNull();
        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBeNull();
    });

    it('ответ без времени — книга не меняется', () => {
        const { policy, book } = makePolicy();

        policy.noteResponse('crm.item.list', {}, { result: [] });
        policy.noteResponse('batch', CMD, { result: { result_time: [] } });

        expect(book.upcoming(DOMAIN, 'crm.item.list', NOW)).toBeNull();
    });
});

describe('BitrixOperationLimitPolicy.blockedBatch — пачка', () => {
    it.each(SETTINGS)(
        'все команды отказаны, сброс известен, фон (%s) — пауза до сброса',
        (_name, refuseBlockedBatch) => {
            const { policy, book, warn } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

            const decision = policy.blockedBatch(
                'batch',
                CMD,
                allBlocked(),
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch }),
            );

            expect(decision?.pauseMs).toBe(
                40 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
            );
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'пачка повторится после сброса через 41 с',
                ),
            );
        },
    );

    it('несколько закрытых методов — ждём самый поздний сброс', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);
        book.remember(DOMAIN, 'tasks.task.list', NOW + 70 * SEC);
        const data = {
            cmd: {
                deals: 'crm.item.list?entityTypeId=2',
                tasks: 'tasks.task.list',
            },
        };

        expect(
            policy.blockedBatch(
                'batch',
                data,
                batchBody({ deals: COMMAND_LIMIT, tasks: COMMAND_LIMIT }),
                attemptOf(BACKGROUND),
            )?.pauseMs,
        ).toBe(70 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS);
    });

    it.each(SETTINGS)(
        'часть команд выполнилась (%s) — пачку не повторяем (запись не задвоится)',
        (_name, refuseBlockedBatch) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

            expect(
                policy.blockedBatch(
                    'batch',
                    CMD,
                    batchBody({ page_1: COMMAND_LIMIT }, { page_0: [] }),
                    attemptOf(BACKGROUND, 2, { refuseBlockedBatch }),
                ),
            ).toBeNull();
        },
    );

    it('команды отказаны по другой причине — не наш случай', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);
        const notFound = { error: '', error_description: 'Not found' };

        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                batchBody({ page_0: COMMAND_LIMIT, page_1: notFound }),
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch: true }),
            ),
        ).toBeNull();
    });

    it('удачная пачка (result_error пустой массив) и не пачка — null', () => {
        const { policy } = makePolicy();

        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                batchBody([]),
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch: true }),
            ),
        ).toBeNull();
        expect(
            policy.blockedBatch(
                'crm.item.list',
                CMD,
                batchBody({ page_0: COMMAND_LIMIT }),
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch: true }),
            ),
        ).toBeNull();
    });
});

describe('BitrixOperationLimitPolicy.blockedBatch — все команды отказаны, ждать нельзя', () => {
    /** Почему ждать нельзя: кто, что с попыткой и когда сброс (null — неизвестен). */
    const CASES: [
        string,
        BitrixCallContext,
        Partial<BitrixOperationLimitAttempt>,
        number | null,
    ][] = [
        ['человек', INTERACTIVE, {}, NOW + 600 * SEC],
        ['фон, который ждёт человек', AWAITED, {}, NOW + 600 * SEC],
        ['фон держит HTTP-соединение', HTTP_HOOK, {}, NOW + 60 * SEC],
        [
            'пауза уже была',
            BACKGROUND,
            { waitedForReset: true },
            NOW + 60 * SEC,
        ],
        [
            'повторов не осталось',
            BACKGROUND,
            { retriesLeft: 0 },
            NOW + 60 * SEC,
        ],
        [
            'фон: сброс неизвестен (книга пуста после перезапуска)',
            BACKGROUND,
            {},
            null,
        ],
        [
            'фон: сброс дальше 10 минут',
            BACKGROUND,
            {},
            NOW + BITRIX_OPERATION_LIMIT_MAX_WAIT_MS + 5 * SEC,
        ],
    ];

    const decide = (
        context: BitrixCallContext,
        extra: Partial<BitrixOperationLimitAttempt>,
        resetAt: number | null,
        refuseBlockedBatch: boolean,
    ) => {
        const { policy, book, warn } = makePolicy();
        if (resetAt !== null) book.remember(DOMAIN, 'crm.item.list', resetAt);
        const decision = policy.blockedBatch(
            'batch',
            CMD,
            allBlocked(),
            attemptOf(context, 2, { ...extra, refuseBlockedBatch }),
        );
        return { decision, warn };
    };

    it.each(CASES)(
        '%s, настройка выключена — ответ как есть, без исключения (как на проде)',
        (_name, context, extra, resetAt) => {
            const { decision, warn } = decide(context, extra, resetAt, false);

            expect(decision).toBeNull();
            expect(warn).not.toHaveBeenCalled();
        },
    );

    it.each(CASES)(
        '%s, настройка включена — отказ «повторите позже», без повтора',
        (_name, context, extra, resetAt) => {
            const { decision, warn } = decide(context, extra, resetAt, true);

            expect(decision?.pauseMs).toBeNull();
            expect(decision?.error).toBeInstanceOf(BitrixMethodBusyError);
            expect(decision?.error.method).toBe('crm.item.list');
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('отказ «повторите позже»'),
            );
        },
    );

    it.each<[string, BitrixCallContext]>([
        ['человек', INTERACTIVE],
        ['фон, который ждёт человек', AWAITED],
    ])(
        '%s, настройка включена — понятный отказ со временем сброса',
        (_name, context) => {
            const { decision } = decide(context, {}, NOW + 600 * SEC, true);

            expect(decision?.error.message).toBe(
                'Метод Битрикса занят до 10:15 МСК — повторите позже',
            );
        },
    );

    it('фон: сброс дальше 10 минут, настройка включена — отказ со временем сброса', () => {
        const { decision } = decide(
            BACKGROUND,
            {},
            NOW + BITRIX_OPERATION_LIMIT_MAX_WAIT_MS + 5 * SEC,
            true,
        );

        expect(decision?.error.message).toBe(
            'Метод Битрикса занят до 10:15 МСК — повторите позже',
        );
    });

    it('сброс известен не у всех закрытых методов: с настройкой — отказ «временно занят», без неё — как есть', () => {
        const data = {
            cmd: { deals: 'crm.item.list', tasks: 'tasks.task.list' },
        };
        const body = batchBody({ deals: COMMAND_LIMIT, tasks: COMMAND_LIMIT });
        const decideTwoMethods = (refuseBlockedBatch: boolean) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);
            return policy.blockedBatch(
                'batch',
                data,
                body,
                attemptOf(BACKGROUND, 2, { refuseBlockedBatch }),
            );
        };

        const refused = decideTwoMethods(true);

        expect(refused?.pauseMs).toBeNull();
        expect(refused?.error.message).toBe(
            'Метод Битрикса временно занят — повторите позже',
        );
        expect(decideTwoMethods(false)).toBeNull();
    });
});
