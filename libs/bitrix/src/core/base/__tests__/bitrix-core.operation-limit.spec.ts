import type { AxiosInstance } from 'axios';
import { TelegramService } from '@lib/telegram/telegram.service';
import { runAsAwaitedCallSource } from '@/core/call-context/call-context';
import {
    BitrixCallContext,
    runAsBackground,
    runAsInteractive,
    runAsManagerAction,
    runWithBitrixCallContext,
} from '../../context/bitrix-call-context';
import { BitrixRateLimiterService } from '../../rate-limit/bitrix-rate-limiter.service';
import type { BitrixRateLimitOverrides } from '../../rate-limit/bitrix-rate-limiter.config';
import { BitrixPortalLaneService } from '../../lane/bitrix-portal-lane.service';
import { BitrixMethodBusyError } from '../../operation-limit/bitrix-method-busy.error';
import { BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS } from '../../operation-limit/bitrix-operation-limit.const';
import { BatchApiService } from '../batch-api.service';
import { BitrixCore } from '../bitrix-core.service';
import { BxAuthType } from '../bx-auth-type.enum';

/**
 * Лимит времени метода (OPERATION_TIME_LIMIT) в ядре: человек — без
 * повтора и с понятным текстом, фон — одна пауза до сброса окна вместо
 * лестницы 10/30/60 с, в том числе когда отказ пришёл с 5xx (сброс
 * неизвестен — пауза до границы минутной корзины); пачка, в
 * которой не выполнилась ни одна команда, — так же (план 22.12.2026,
 * шаг 8; задача 9, пункт 4). Ожидание — на всех порталах (задача 13): от
 * места фона зависит только пачка, которую ждать нельзя, — с ним отказ,
 * без него ответ как есть, как на проде.
 */

const NOW = Date.UTC(2026, 11, 23, 7, 5, 0);
const SEC = 1_000;
const LANE_ON: BitrixRateLimitOverrides = { backgroundLaneEnabled: true };
/** Портал без настройки (по умолчанию): место фона выключено. */
const LANE_OFF: BitrixRateLimitOverrides = {};
const SETTINGS: [string, BitrixRateLimitOverrides][] = [
    ['настройка выключена (по умолчанию)', LANE_OFF],
    ['настройка включена', LANE_ON],
];
/** Фон, который держит HTTP-соединение (ручка с @BackgroundCalls). */
const httpHook = (): BitrixCallContext => ({
    callClass: 'background',
    source: 'POST /event-sales-hook/pozvon',
    answersHttpRequest: true,
});

/** Свой портал на каждый тест: книга сбросов общая на процесс. */
let portal = 0;
const nextDomain = (): string => {
    portal += 1;
    return `otl-${portal}.bitrix24.ru`;
};

const limitError = (status = 429) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
        response: {
            status,
            data: {
                error: 'OPERATION_TIME_LIMIT',
                error_description:
                    'Method is blocked due to operation time limit.',
            },
        },
    });

/** Отказ, в котором Битрикс сам назвал момент сброса. */
const limitErrorWithReset = (resetAtMs: number) => {
    const error = limitError();
    Object.assign(error.response.data, {
        time: { operating_reset_at: resetAtMs / 1000 },
    });
    return error;
};

/** Удачный ответ со сбросом окна метода через `inSec` секунд. */
const okWithReset = (inSec: number) => ({
    result: [],
    time: { operating: 470, operating_reset_at: (NOW + inSec * SEC) / 1000 },
});

const COMMAND_LIMIT = {
    error: 'OPERATION_TIME_LIMIT',
    error_description: 'Method is blocked due to operation time limit.',
};
const PAGES = {
    halt: 0,
    cmd: {
        page_0: 'crm.item.list?entityTypeId=2&start=0',
        page_1: 'crm.item.list?entityTypeId=2&start=50',
    },
};
const batchOk = (resetInSec: number) => ({
    result: {
        result: { page_0: [], page_1: [] },
        result_error: [],
        result_time: {
            page_0: { operating_reset_at: (NOW + resetInSec * SEC) / 1000 },
            page_1: { operating_reset_at: (NOW + resetInSec * SEC) / 1000 },
        },
    },
});
const batchBlocked = () => ({
    result: {
        result: [],
        result_error: { page_0: COMMAND_LIMIT, page_1: COMMAND_LIMIT },
        result_time: [],
    },
});

interface CoreOptions {
    /** Настройки портала; по умолчанию место фона выключено. */
    overrides?: BitrixRateLimitOverrides;
    lane?: (events: string[]) => BitrixPortalLaneService;
}

const makeCore = (
    responses: unknown[],
    { overrides = LANE_OFF, lane }: CoreOptions = {},
) => {
    const events: string[] = [];
    const alert = jest.fn().mockResolvedValue(undefined);
    const acquire = jest.fn(() => {
        events.push('acquire');
        return Promise.resolve();
    });
    const core = new BitrixCore(
        { sendMessageAdminError: alert } as unknown as TelegramService,
        BxAuthType.HOOK,
        nextDomain(),
        null,
        'rest/1/key',
        { acquire } as unknown as BitrixRateLimiterService,
        overrides,
        lane?.(events),
    );
    const warn = jest.spyOn(core.logger, 'warn').mockImplementation();
    jest.spyOn(core.logger, 'error').mockImplementation();
    jest.spyOn(core.logger, 'log').mockImplementation();

    const queue = [...responses];
    const post = jest.fn(() => {
        events.push('post');
        const next = queue.shift();
        return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve({ data: next });
    });
    (
        core as unknown as { axiosInstance: { post: typeof post } }
    ).axiosInstance = { post };
    return { core, post, alert, warn, events };
};

const alertTexts = (alert: jest.Mock): string[] =>
    alert.mock.calls.map(call => String((call as unknown[])[0]));

/** Место-заглушка: пишет шаги в общий журнал. */
const fakeLane = (events: string[]) =>
    ({
        enter: () => {
            events.push('enter');
            return Promise.resolve({
                release: () => {
                    events.push('release');
                    return Promise.resolve();
                },
            });
        },
    }) as unknown as BitrixPortalLaneService;

/** Пауза до сброса через `inSec` секунд с запасом, в секундах тревоги. */
const pauseSec = (inSec: number): number =>
    (inSec * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS) / 1000;

describe('BitrixCore.request: лимит времени метода (OPERATION_TIME_LIMIT)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe.each(SETTINGS)('одиночный вызов, %s', (_name, overrides) => {
        it('человек: одна попытка, понятный текст со временем сброса, без «попытки исчерпаны»', async () => {
            const { core, post, alert } = makeCore(
                [okWithReset(600), limitError()],
                { overrides },
            );
            await runAsInteractive('GET /card', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runAsInteractive('GET /card', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
            expect((failure as Error).message).toBe(
                'Метод Битрикса занят до 10:15 МСК — повторите позже',
            );
            const texts = alertTexts(alert);
            expect(texts).toHaveLength(1);
            expect(texts[0]).not.toContain('ПОПЫТКИ ИСЧЕРПАНЫ');
        });

        it('фон: пауза до известного сброса (не лестница 10/30/60 с), затем повтор', async () => {
            const { core, post, alert } = makeCore(
                [okWithReset(60), limitError(), { result: 'ok' }],
                { overrides },
            );
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            let result: unknown = null;
            const request = runAsBackground('cron:test', () =>
                core.request<{ result: string }>('crm.item.list', {}),
            ).then(response => {
                result = response.data.result;
            });
            await jest.advanceTimersByTimeAsync(0);
            expect(post).toHaveBeenCalledTimes(2);
            // Счёт попыток профиля фона прежний: пауза — один из повторов.
            expect(alertTexts(alert)[0]).toContain(
                `Попытка 1 из 3, повтор через ${pauseSec(60)} с.`,
            );

            // Лестница 5xx повторила бы через 10 с — здесь ждём сброса окна.
            await jest.advanceTimersByTimeAsync(30 * SEC);
            expect(post).toHaveBeenCalledTimes(2);

            await jest.advanceTimersByTimeAsync(31 * SEC);
            await request;
            expect(post).toHaveBeenCalledTimes(3);
            expect(result).toBe('ok');
        });

        it('действие менеджера (отчёт «Звонков», интерактив): пауза до сброса и повтор вместо отказа', async () => {
            const { core, post, alert } = makeCore(
                [okWithReset(600 - 1), limitError(), { result: 'ok' }],
                { overrides },
            );
            const asReport = <T>(work: () => Promise<T>): Promise<T> =>
                runAsManagerAction(() =>
                    runAsInteractive('queue:event-sales-flow', work),
                );
            await asReport(() => core.request('crm.item.list', {}));

            const request = asReport(() =>
                core.request<{ result: string }>('crm.item.list', {}),
            );
            await jest.advanceTimersByTimeAsync(9 * 60 * SEC);
            expect(post).toHaveBeenCalledTimes(2);
            expect(alertTexts(alert)[0]).toContain('повтор через');

            await jest.advanceTimersByTimeAsync(60 * SEC);
            expect((await request).data.result).toBe('ok');
            expect(post).toHaveBeenCalledTimes(3);
        });

        it('действие менеджера, которое держит HTTP: отказ сразу, без паузы', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()], {
                overrides,
            });
            const inHook = <T>(work: () => Promise<T>): Promise<T> =>
                runWithBitrixCallContext(httpHook(), () =>
                    runAsManagerAction(work),
                );
            await inHook(() => core.request('crm.item.list', {}));

            const failure = await inHook(() =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
            expect(post).toHaveBeenCalledTimes(2);
        });

        it('фон: отказ пришёл с 5xx — та же пауза до сброса, не лестница 5xx', async () => {
            const { core, post, alert } = makeCore(
                [okWithReset(40), limitError(503), { result: 'ok' }],
                { overrides },
            );
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const request = runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );
            await jest.advanceTimersByTimeAsync(0);
            // Бюджет попыток 5xx не поднимается: это лимит времени, не всплеск.
            expect(alertTexts(alert)[0]).toContain(
                `Попытка 1 из 3, повтор через ${pauseSec(40)} с.`,
            );

            await jest.advanceTimersByTimeAsync(20 * SEC);
            expect(post).toHaveBeenCalledTimes(2);

            await jest.advanceTimersByTimeAsync(21 * SEC);
            await request;
            expect(post).toHaveBeenCalledTimes(3);
        });

        it('фон: сброс неизвестен (HTTP 429) — сразу отказ «повторите позже», без повторов', async () => {
            const { core, post } = makeCore([limitError(429)], {
                overrides,
            });

            const failure = await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(1);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
            expect((failure as Error).message).toBe(
                'Метод Битрикса временно занят — повторите позже',
            );
        });

        it('фон: сброс неизвестен, отказ с 5xx — пауза до границы минутной корзины и повтор (на проде повторялся)', async () => {
            // 07:05:25 — до границы корзины 35 с, с запасом 36 с.
            jest.setSystemTime(NOW + 25 * SEC);
            const { core, post, alert } = makeCore(
                [limitError(503), { result: 'ok' }],
                { overrides },
            );

            const request = runAsBackground('cron:test', () =>
                core.request<{ result: string }>('crm.item.list', {}),
            );
            await jest.advanceTimersByTimeAsync(0);
            expect(alertTexts(alert)[0]).toContain(
                `Попытка 1 из 3, повтор через ${pauseSec(35)} с.`,
            );

            await jest.advanceTimersByTimeAsync(35 * SEC);
            expect(post).toHaveBeenCalledTimes(1);

            await jest.advanceTimersByTimeAsync(1 * SEC);
            const response = await request;
            expect(post).toHaveBeenCalledTimes(2);
            expect(response.data.result).toBe('ok');
        });

        it('фон: сброс неизвестен, отказ с 5xx, после паузы снова закрыт — отказ «попытки исчерпаны», второй паузы нет', async () => {
            const { core, post, alert } = makeCore(
                [limitError(503), limitError(503)],
                { overrides },
            );

            const request = runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);
            await jest.advanceTimersByTimeAsync(61 * SEC);

            expect(await request).toBeInstanceOf(BitrixMethodBusyError);
            expect(post).toHaveBeenCalledTimes(2);
            const texts = alertTexts(alert);
            expect(texts).toHaveLength(2);
            expect(texts[0]).toContain(
                `Попытка 1 из 3, повтор через ${pauseSec(60)} с.`,
            );
            expect(texts[1]).toContain('ПОПЫТКИ ИСЧЕРПАНЫ (2 из 3)');
        });

        it('фон: сброс дальше 10 минут — сразу отказ со временем сброса', async () => {
            const { core, post } = makeCore([okWithReset(900), limitError()], {
                overrides,
            });
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect((failure as Error).message).toBe(
                'Метод Битрикса занят до 10:20 МСК — повторите позже',
            );
        });

        it('фон, который ждёт человек (отчёт), — без паузы и повтора', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()], {
                overrides,
            });
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runAsAwaitedCallSource(
                'queue:kpi-report',
                'Отчёт KPI',
                () => core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });

        it('хук держит HTTP-соединение (@BackgroundCalls) — отказ сразу, без паузы', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()], {
                overrides,
            });
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runWithBitrixCallContext(httpHook(), () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });

        it('после паузы метод снова закрыт — отказ, второй паузы нет', async () => {
            const { core, post, alert } = makeCore(
                [okWithReset(20), limitError(), limitError()],
                { overrides },
            );
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const request = runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);
            await jest.advanceTimersByTimeAsync(21 * SEC);

            expect(await request).toBeInstanceOf(BitrixMethodBusyError);
            expect(post).toHaveBeenCalledTimes(3);
            const texts = alertTexts(alert);
            expect(texts).toHaveLength(2);
            expect(texts[0]).toContain(
                `Попытка 1 из 3, повтор через ${pauseSec(20)} с.`,
            );
            // Повтор был обещан, а запрос так и не выполнен: в тревоге —
            // тело ответа Битрикса, и без пометки этого не видно.
            expect(texts[1]).toContain('ПОПЫТКИ ИСЧЕРПАНЫ (2 из 3)');
        });

        it('после повтора иного сбоя (5xx) метод закрыт, ждать нельзя — отказ «попытки исчерпаны»', async () => {
            const serverError = Object.assign(
                new Error('Request failed with status code 500'),
                {
                    response: {
                        status: 500,
                        data: { error: 'INTERNAL_SERVER_ERROR' },
                    },
                },
            );
            const { core, post, alert } = makeCore(
                [serverError, limitError(429)],
                { overrides },
            );

            const request = runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);
            await jest.advanceTimersByTimeAsync(10 * SEC);

            expect(await request).toBeInstanceOf(BitrixMethodBusyError);
            expect(post).toHaveBeenCalledTimes(2);
            const texts = alertTexts(alert);
            expect(texts[0]).toContain('Попытка 1 из 4, повтор через 10 с.');
            expect(texts[1]).toContain('ПОПЫТКИ ИСЧЕРПАНЫ (2 из 4)');
        });

        it('пауза — одна на вызов: метод снова закрыт и сброс снова известен — отказ', async () => {
            const { core, post } = makeCore(
                [
                    okWithReset(20),
                    limitError(),
                    limitErrorWithReset(NOW + 90 * SEC),
                    { result: 'ok' },
                ],
                { overrides },
            );
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const request = runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);
            await jest.advanceTimersByTimeAsync(21 * SEC);

            expect(await request).toBeInstanceOf(BitrixMethodBusyError);
            expect(post).toHaveBeenCalledTimes(3);
        });

        it('повторов у вызова нет (retries: 0) — отказ без паузы', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()], {
                overrides,
            });
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}, 0),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });
    });

    it('место фона снято до паузы до сброса, повтор берёт его заново', async () => {
        const { core, events } = makeCore(
            [okWithReset(30), limitError(), { result: 1 }],
            { overrides: LANE_ON, lane: fakeLane },
        );
        await runAsBackground('cron:test', () =>
            core.request('crm.item.list', {}),
        );
        events.length = 0;

        const request = runAsBackground('cron:test', () =>
            core.request('crm.item.list', {}),
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(events).toEqual(['acquire', 'enter', 'post', 'release']);

        await jest.advanceTimersByTimeAsync(31 * SEC);
        await request;
        expect(events).toEqual([
            'acquire',
            'enter',
            'post',
            'release',
            'acquire',
            'enter',
            'post',
            'release',
        ]);
    });

    describe('пачка (ошибки команд при HTTP 200)', () => {
        it.each(SETTINGS)(
            'фон, %s: все команды отказаны — пауза до сброса и повтор пачки',
            async (_name, overrides) => {
                const { core, post, warn, alert } = makeCore(
                    [batchOk(45), batchBlocked(), batchOk(600)],
                    { overrides },
                );
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const request = runAsBackground('cron:test', () =>
                    core.request<ReturnType<typeof batchOk>>('batch', PAGES),
                );
                await jest.advanceTimersByTimeAsync(0);
                expect(post).toHaveBeenCalledTimes(2);
                expect(warn).toHaveBeenCalledWith(
                    expect.stringContaining('пачка повторится после сброса'),
                );
                // Тревога на попытку с пометкой «повтор», как у одиночного вызова.
                const texts = alertTexts(alert);
                expect(texts).toHaveLength(1);
                expect(texts[0]).toContain(
                    `Попытка 1 из 3, повтор через ${pauseSec(45)} с.`,
                );
                expect(texts[0]).toContain('Bitrix API error (batch)');

                await jest.advanceTimersByTimeAsync(46 * SEC);
                const response = await request;
                expect(post).toHaveBeenCalledTimes(3);
                expect(response.data.result.result_error).toEqual([]);
                expect(alertTexts(alert)).toHaveLength(1);
            },
        );

        it.each(SETTINGS)(
            'фон, %s: часть команд выполнилась — ответ как есть, без повтора',
            async (_name, overrides) => {
                const partial = {
                    result: {
                        result: { page_0: [] },
                        result_error: { page_1: COMMAND_LIMIT },
                        result_time: [],
                    },
                };
                const { core, post } = makeCore([batchOk(45), partial], {
                    overrides,
                });
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const response = await runAsBackground('cron:test', () =>
                    core.request<typeof partial>('batch', PAGES),
                );

                expect(post).toHaveBeenCalledTimes(2);
                expect(response.data).toBe(partial);
            },
        );

        describe('ждать нельзя, настройка выключена — ответ как есть, без исключения (как на проде)', () => {
            /** Пачка отдана вызывающему с ошибками команд как есть. */
            const expectAsIs = (
                response: { data: ReturnType<typeof batchBlocked> },
                post: jest.Mock,
                calls: number,
            ) => {
                expect(post).toHaveBeenCalledTimes(calls);
                expect(response.data.result.result_error).toEqual({
                    page_0: COMMAND_LIMIT,
                    page_1: COMMAND_LIMIT,
                });
            };

            it('человек', async () => {
                const { core, post } = makeCore([batchOk(60), batchBlocked()]);
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const response = await runAsInteractive('GET /report', () =>
                    core.request<ReturnType<typeof batchBlocked>>(
                        'batch',
                        PAGES,
                    ),
                );

                expectAsIs(response, post, 2);
            });

            it('хук держит HTTP-соединение', async () => {
                const { core, post } = makeCore([batchOk(60), batchBlocked()]);
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const response = await runWithBitrixCallContext(
                    httpHook(),
                    () =>
                        core.request<ReturnType<typeof batchBlocked>>(
                            'batch',
                            PAGES,
                        ),
                );

                expectAsIs(response, post, 2);
            });

            it('фон: сброс неизвестен (книга пуста после перезапуска)', async () => {
                const { core, post } = makeCore([batchBlocked()]);

                const response = await runAsBackground('cron:test', () =>
                    core.request<ReturnType<typeof batchBlocked>>(
                        'batch',
                        PAGES,
                    ),
                );

                expectAsIs(response, post, 1);
            });

            it('фон: сброс дальше 10 минут', async () => {
                const { core, post } = makeCore([batchOk(900), batchBlocked()]);
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const response = await runAsBackground('cron:test', () =>
                    core.request<ReturnType<typeof batchBlocked>>(
                        'batch',
                        PAGES,
                    ),
                );

                expectAsIs(response, post, 2);
            });

            it('фон: после паузы снова отказаны все — второй паузы нет', async () => {
                const { core, post, alert } = makeCore([
                    batchOk(20),
                    batchBlocked(),
                    batchBlocked(),
                ]);
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const request = runAsBackground('cron:test', () =>
                    core.request<ReturnType<typeof batchBlocked>>(
                        'batch',
                        PAGES,
                    ),
                );
                await jest.advanceTimersByTimeAsync(21 * SEC);

                expectAsIs(await request, post, 3);
                // Тревога — только на паузу; ошибки команд ответа «как есть»
                // разбирает и шлёт слой пачки, как на проде.
                expect(alertTexts(alert)).toHaveLength(1);
            });
        });

        describe('ждать нельзя, настройка включена — отказ «повторите позже»', () => {
            it('человек: без повтора, понятный отказ со временем сброса', async () => {
                const { core, post } = makeCore(
                    [batchOk(600), batchBlocked()],
                    { overrides: LANE_ON },
                );
                await runAsInteractive('GET /report', () =>
                    core.request('batch', PAGES),
                );

                const failure = await runAsInteractive('GET /report', () =>
                    core.request('batch', PAGES),
                ).catch((error: unknown) => error);

                expect(post).toHaveBeenCalledTimes(2);
                expect(failure).toBeInstanceOf(BitrixMethodBusyError);
                expect((failure as Error).message).toBe(
                    'Метод Битрикса занят до 10:15 МСК — повторите позже',
                );
            });

            it('фон: сброс неизвестен (книга пуста после перезапуска) — отказ, а не пустой ответ', async () => {
                const { core, post } = makeCore([batchBlocked()], {
                    overrides: LANE_ON,
                });

                const failure = await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                ).catch((error: unknown) => error);

                expect(post).toHaveBeenCalledTimes(1);
                expect(failure).toBeInstanceOf(BitrixMethodBusyError);
                expect((failure as Error).message).toBe(
                    'Метод Битрикса временно занят — повторите позже',
                );
            });

            it('фон: сброс дальше 10 минут — отказ без паузы', async () => {
                const { core, post } = makeCore(
                    [batchOk(900), batchBlocked()],
                    { overrides: LANE_ON },
                );
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const failure = await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                ).catch((error: unknown) => error);

                expect(post).toHaveBeenCalledTimes(2);
                expect(failure).toBeInstanceOf(BitrixMethodBusyError);
            });

            it('фон: после паузы снова отказаны все — отказ, второй паузы нет', async () => {
                const { core, post, alert } = makeCore(
                    [batchOk(20), batchBlocked(), batchBlocked()],
                    { overrides: LANE_ON },
                );
                await runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                );

                const request = runAsBackground('cron:test', () =>
                    core.request('batch', PAGES),
                ).catch((error: unknown) => error);
                await jest.advanceTimersByTimeAsync(21 * SEC);

                expect(await request).toBeInstanceOf(BitrixMethodBusyError);
                expect(post).toHaveBeenCalledTimes(3);
                // Тревога ядра — на паузу; об отказе тревожит слой пачки.
                expect(alertTexts(alert)).toHaveLength(1);
            });

            it('строгий отчётный воркер останавливается с понятной причиной, а не пишет пустой результат', async () => {
                const { core } = makeCore([batchBlocked()], {
                    overrides: LANE_ON,
                });
                const batch = new BatchApiService(core, {} as AxiosInstance);
                batch.addCmdBatch('page_0', 'crm.item.list', {
                    entityTypeId: 2,
                    start: 0,
                });
                batch.addCmdBatch('page_1', 'crm.item.list', {
                    entityTypeId: 2,
                    start: 50,
                });

                const failure = await runAsBackground(
                    'cron:kpi-sheet-hourly',
                    () => batch.callBatchWithConcurrency(1, { strict: true }),
                ).catch((error: unknown) => error);

                expect(failure).toBeInstanceOf(Error);
                expect((failure as Error).message).toContain(
                    'Метод Битрикса временно занят — повторите позже',
                );
            });
        });
    });
});
