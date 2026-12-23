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
 * фон — одна пауза до известного сброса не дольше 10 минут, иначе отказ;
 * пачка повторяется, только если не выполнилась ни одна её команда, а
 * ждать нельзя — отказ. Ожидание и отказ пачки — только на портале с
 * местом фона: без настройки поведение прежнее.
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

/** Попытка на портале с местом фона; `extra` — что поменять. */
const attemptOf = (
    context: BitrixCallContext,
    retriesLeft = 2,
    extra: Partial<BitrixOperationLimitAttempt> = {},
): BitrixOperationLimitAttempt => ({
    context,
    retriesLeft,
    enabled: true,
    waitedForReset: false,
    ...extra,
});

const makePolicy = () => {
    const book = new BitrixOperatingResetBook();
    const warn = jest.fn();
    const policy = new BitrixOperationLimitPolicy(
        { domain: DOMAIN, logger: { warn } },
        book,
        () => NOW,
    );
    return { policy, book, warn };
};

const limitError = (time?: Record<string, unknown>) => ({
    message: 'Request failed with status code 429',
    response: {
        status: 429,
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

    it('фон: сброс из последнего удачного ответа (книга) — пауза до сброса с запасом', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 90 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError(),
            attemptOf(BACKGROUND, 2),
        );

        expect(decision?.pauseMs).toBe(
            90 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
        );
        expect(decision?.error.resetAt).toBe(NOW + 90 * SEC);
    });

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

    it('фон: сброс неизвестен — отказ «повторите позже» без лестницы пауз', () => {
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
    it('настройка портала выключена — отказ сразу, как раньше (текст понятнее)', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);

        const decision = policy.onFailure(
            'crm.item.list',
            limitError(),
            attemptOf(BACKGROUND, 2, { enabled: false }),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error.message).toBe(
            'Метод Битрикса занят до 10:06 МСК — повторите позже',
        );
    });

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

    it('фон держит HTTP-соединение (хук с @BackgroundCalls) — без паузы', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 60 * SEC);
        const hook: BitrixCallContext = {
            callClass: 'background',
            source: 'POST /event-sales-hook/pozvon-v2',
            answersHttpRequest: true,
        };

        expect(
            policy.onFailure('crm.item.list', limitError(), attemptOf(hook))
                ?.pauseMs,
        ).toBeNull();
    });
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

    it('разбор ответа сломался — исключения нет, исход вызова не меняется', () => {
        const { policy, book } = makePolicy();
        const broken = Object.defineProperty({}, 'result', {
            get: () => {
                throw new Error('сломанный ответ');
            },
        });

        expect(() => policy.noteResponse('batch', CMD, broken)).not.toThrow();
        expect(
            policy.blockedBatch('batch', CMD, broken, attemptOf(BACKGROUND)),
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
    const allBlocked = () =>
        batchBody({ page_0: COMMAND_LIMIT, page_1: COMMAND_LIMIT });

    it('все команды отказаны, сброс известен, фон — пауза до сброса', () => {
        const { policy, book, warn } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

        const decision = policy.blockedBatch(
            'batch',
            CMD,
            allBlocked(),
            attemptOf(BACKGROUND),
        );

        expect(decision?.pauseMs).toBe(
            40 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('пачка повторится после сброса через 41 с'),
        );
    });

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

    it('сброс известен не у всех закрытых методов — отказ «повторите позже», а не пустой ответ', () => {
        const { policy, book, warn } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);
        const data = {
            cmd: { deals: 'crm.item.list', tasks: 'tasks.task.list' },
        };

        const decision = policy.blockedBatch(
            'batch',
            data,
            batchBody({ deals: COMMAND_LIMIT, tasks: COMMAND_LIMIT }),
            attemptOf(BACKGROUND),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error).toBeInstanceOf(BitrixMethodBusyError);
        expect(decision?.error.message).toBe(
            'Метод Битрикса временно занят — повторите позже',
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('отказ «повторите позже»'),
        );
    });

    it('фон: сброс неизвестен (книга пуста после перезапуска) — отказ', () => {
        const { policy } = makePolicy();

        const decision = policy.blockedBatch(
            'batch',
            CMD,
            allBlocked(),
            attemptOf(BACKGROUND),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error).toBeInstanceOf(BitrixMethodBusyError);
    });

    it('фон: сброс дальше 10 минут — отказ со временем сброса', () => {
        const { policy, book } = makePolicy();
        book.remember(
            DOMAIN,
            'crm.item.list',
            NOW + BITRIX_OPERATION_LIMIT_MAX_WAIT_MS + 5 * SEC,
        );

        const decision = policy.blockedBatch(
            'batch',
            CMD,
            allBlocked(),
            attemptOf(BACKGROUND),
        );

        expect(decision?.pauseMs).toBeNull();
        expect(decision?.error.message).toBe(
            'Метод Битрикса занят до 10:15 МСК — повторите позже',
        );
    });

    it.each<[string, BitrixCallContext]>([
        ['человек', INTERACTIVE],
        ['фон, который ждёт человек', AWAITED],
    ])(
        '%s: все команды отказаны — без повтора, понятный отказ со временем сброса',
        (_name, context) => {
            const { policy, book } = makePolicy();
            book.remember(DOMAIN, 'crm.item.list', NOW + 600 * SEC);

            const decision = policy.blockedBatch(
                'batch',
                CMD,
                allBlocked(),
                attemptOf(context),
            );

            expect(decision?.pauseMs).toBeNull();
            expect(decision?.error.message).toBe(
                'Метод Битрикса занят до 10:15 МСК — повторите позже',
            );
            expect(decision?.error.method).toBe('crm.item.list');
        },
    );

    it('настройка портала выключена — ответ как есть, как раньше', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                allBlocked(),
                attemptOf(BACKGROUND, 2, { enabled: false }),
            ),
        ).toBeNull();
    });

    it('часть команд выполнилась — пачку не повторяем (запись не задвоится)', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);

        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                batchBody({ page_1: COMMAND_LIMIT }, { page_0: [] }),
                attemptOf(BACKGROUND),
            ),
        ).toBeNull();
    });

    it('команды отказаны по другой причине — не наш случай', () => {
        const { policy, book } = makePolicy();
        book.remember(DOMAIN, 'crm.item.list', NOW + 40 * SEC);
        const notFound = { error: '', error_description: 'Not found' };

        expect(
            policy.blockedBatch(
                'batch',
                CMD,
                batchBody({ page_0: COMMAND_LIMIT, page_1: notFound }),
                attemptOf(BACKGROUND),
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
                attemptOf(BACKGROUND),
            ),
        ).toBeNull();
        expect(
            policy.blockedBatch(
                'crm.item.list',
                CMD,
                batchBody({ page_0: COMMAND_LIMIT }),
                attemptOf(BACKGROUND),
            ),
        ).toBeNull();
    });
});
