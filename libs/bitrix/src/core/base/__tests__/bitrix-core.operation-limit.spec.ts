import type { AxiosInstance } from 'axios';
import { TelegramService } from '@lib/telegram/telegram.service';
import { runAsAwaitedCallSource } from '@/core/call-context/call-context';
import {
    runAsBackground,
    runAsInteractive,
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
 * Лимит времени метода (OPERATION_TIME_LIMIT, HTTP 429) в ядре: человек —
 * без повтора и с понятным текстом, фон — одна пауза до сброса окна вместо
 * лестницы 10/30/60 с; пачка, в которой не выполнилась ни одна команда, —
 * так же, а ждать нельзя — отказ (план 22.12.2026, шаг 8; задача 9,
 * пункт 4). Ожидание и отказ пачки — только на портале с местом фона:
 * без настройки поведение прежнее.
 */

const NOW = Date.UTC(2026, 11, 23, 7, 5, 0);
const SEC = 1_000;
const LANE_ON: BitrixRateLimitOverrides = { backgroundLaneEnabled: true };
/** Портал без настройки: место фона и ожидание сброса выключены. */
const LANE_OFF: BitrixRateLimitOverrides = {};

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
    /** Настройки портала; по умолчанию место фона включено. */
    overrides?: BitrixRateLimitOverrides;
    lane?: (events: string[]) => BitrixPortalLaneService;
}

const makeCore = (
    responses: unknown[],
    { overrides = LANE_ON, lane }: CoreOptions = {},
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

describe('BitrixCore.request: лимит времени метода (OPERATION_TIME_LIMIT)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('одиночный вызов', () => {
        it('человек: одна попытка, понятный текст со временем сброса, без «попытки исчерпаны»', async () => {
            const { core, post, alert } = makeCore([
                okWithReset(600),
                limitError(),
            ]);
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
            const { core, post, alert } = makeCore([
                okWithReset(60),
                limitError(),
                { result: 'ok' },
            ]);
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
            expect(alertTexts(alert)[0]).toContain(
                `повтор через ${(60 * SEC + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS) / 1000} с`,
            );

            // Лестница 5xx повторила бы через 10 с — здесь ждём сброса окна.
            await jest.advanceTimersByTimeAsync(30 * SEC);
            expect(post).toHaveBeenCalledTimes(2);

            await jest.advanceTimersByTimeAsync(31 * SEC);
            await request;
            expect(post).toHaveBeenCalledTimes(3);
            expect(result).toBe('ok');
        });

        it.each([429, 503])(
            'фон: сброс неизвестен (HTTP %s) — сразу отказ «повторите позже», без повторов',
            async status => {
                const { core, post } = makeCore([limitError(status)]);

                const failure = await runAsBackground('cron:test', () =>
                    core.request('crm.item.list', {}),
                ).catch((error: unknown) => error);

                expect(post).toHaveBeenCalledTimes(1);
                expect((failure as Error).message).toBe(
                    'Метод Битрикса временно занят — повторите позже',
                );
            },
        );

        it('фон, который ждёт человек (отчёт), — без паузы и повтора', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()]);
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

        it('после паузы метод снова закрыт — отказ, а не новая пауза', async () => {
            const { core, post } = makeCore([
                okWithReset(20),
                limitError(),
                limitError(),
            ]);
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

        it('пауза — одна на вызов: метод снова закрыт и сброс снова известен — отказ', async () => {
            const { core, post } = makeCore([
                okWithReset(20),
                limitError(),
                limitErrorWithReset(NOW + 90 * SEC),
                { result: 'ok' },
            ]);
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

        it('настройка портала выключена: фон — отказ сразу, без паузы (как раньше)', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()], {
                overrides: LANE_OFF,
            });
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });

        it('хук держит HTTP-соединение (@BackgroundCalls) — отказ сразу, без паузы', async () => {
            const { core, post } = makeCore([okWithReset(60), limitError()]);
            await runAsBackground('cron:test', () =>
                core.request('crm.item.list', {}),
            );

            const failure = await runWithBitrixCallContext(
                {
                    callClass: 'background',
                    source: 'POST /event-sales-hook/pozvon-v2',
                    answersHttpRequest: true,
                },
                () => core.request('crm.item.list', {}),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });

        it('место фона снято до паузы до сброса, повтор берёт его заново', async () => {
            const { core, events } = makeCore(
                [okWithReset(30), limitError(), { result: 1 }],
                { lane: fakeLane },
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
    });

    describe('пачка (ошибки команд при HTTP 200)', () => {
        it('фон: все команды отказаны — пауза до сброса и повтор пачки', async () => {
            const { core, post, warn } = makeCore([
                batchOk(45),
                batchBlocked(),
                batchOk(600),
            ]);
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

            await jest.advanceTimersByTimeAsync(46 * SEC);
            const response = await request;
            expect(post).toHaveBeenCalledTimes(3);
            expect(response.data.result.result_error).toEqual([]);
        });

        it('человек: все команды отказаны — без повтора, понятный отказ со временем сброса', async () => {
            const { core, post } = makeCore([batchOk(600), batchBlocked()]);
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

        it('фон: часть команд выполнилась — ответ как есть, без повтора', async () => {
            const partial = {
                result: {
                    result: { page_0: [] },
                    result_error: { page_1: COMMAND_LIMIT },
                    result_time: [],
                },
            };
            const { core, post } = makeCore([batchOk(45), partial]);
            await runAsBackground('cron:test', () =>
                core.request('batch', PAGES),
            );

            await runAsBackground('cron:test', () =>
                core.request('batch', PAGES),
            );

            expect(post).toHaveBeenCalledTimes(2);
        });

        it('фон: сброс неизвестен (книга пуста после перезапуска) — отказ «повторите позже», а не пустой ответ', async () => {
            const { core, post } = makeCore([batchBlocked()]);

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
            const { core, post } = makeCore([batchOk(900), batchBlocked()]);
            await runAsBackground('cron:test', () =>
                core.request('batch', PAGES),
            );

            const failure = await runAsBackground('cron:test', () =>
                core.request('batch', PAGES),
            ).catch((error: unknown) => error);

            expect(post).toHaveBeenCalledTimes(2);
            expect(failure).toBeInstanceOf(BitrixMethodBusyError);
        });

        it('строгий отчётный воркер останавливается с понятной причиной, а не пишет пустой результат', async () => {
            const { core } = makeCore([batchBlocked()]);
            const batch = new BatchApiService(core, {} as AxiosInstance);
            batch.addCmdBatch('page_0', 'crm.item.list', {
                entityTypeId: 2,
                start: 0,
            });
            batch.addCmdBatch('page_1', 'crm.item.list', {
                entityTypeId: 2,
                start: 50,
            });

            const failure = await runAsBackground('cron:kpi-sheet-hourly', () =>
                batch.callBatchWithConcurrency(1, { strict: true }),
            ).catch((error: unknown) => error);

            expect(failure).toBeInstanceOf(Error);
            expect((failure as Error).message).toContain(
                'Метод Битрикса временно занят — повторите позже',
            );
        });

        it('настройка портала выключена — ответ как есть, без паузы и отказа (как раньше)', async () => {
            const { core, post } = makeCore([batchOk(45), batchBlocked()], {
                overrides: LANE_OFF,
            });
            await runAsBackground('cron:test', () =>
                core.request('batch', PAGES),
            );

            const response = await runAsBackground('cron:test', () =>
                core.request<ReturnType<typeof batchBlocked>>('batch', PAGES),
            );

            expect(post).toHaveBeenCalledTimes(2);
            expect(response.data.result.result_error).toEqual({
                page_0: COMMAND_LIMIT,
                page_1: COMMAND_LIMIT,
            });
        });
    });
});
