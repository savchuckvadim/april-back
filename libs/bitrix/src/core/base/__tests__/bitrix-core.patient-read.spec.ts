import { TelegramService } from '@lib/telegram/telegram.service';
import {
    BITRIX_CALL_CLASS,
    runAsBackground,
    runAsInteractive,
    runAsPatientRead,
} from '../../context/bitrix-call-context';
import { BitrixRateLimiterService } from '../../rate-limit/bitrix-rate-limiter.service';
import { BitrixCore } from '../bitrix-core.service';
import {
    BITRIX_REQUEST_PROFILES,
    bitrixRequestProfileOf,
} from '../bitrix-request-profile';
import { BxAuthType } from '../bx-auth-type.enum';

/**
 * Обязательное чтение пережидает всплеск 500 дольше, чем даёт класс:
 * garantservisvoronezh 22–28.12.2026 — отчёты менеджеров падали на чтении
 * карточек, хотя через несколько секунд Битрикс уже отвечал.
 */
const PAUSES = [3_000, 10_000, 20_000];
const OK = { result: { ID: '1' } };

const httpError = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status, data: {} },
    });

const makeCore = (responses: unknown[]) => {
    const core = new BitrixCore(
        {
            sendMessageAdminError: jest.fn().mockResolvedValue(undefined),
        } as unknown as TelegramService,
        BxAuthType.HOOK,
        'garantservisvoronezh.bitrix24.ru',
        null,
        'rest/1/key',
        {
            acquire: jest.fn().mockResolvedValue(undefined),
        } as unknown as BitrixRateLimiterService,
    );
    for (const level of ['warn', 'error', 'log'] as const) {
        jest.spyOn(core.logger, level).mockImplementation(() => undefined);
    }
    const queue = [...responses];
    const post = jest.fn(() => {
        const next = queue.shift();
        return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve({ data: next });
    });
    (
        core as unknown as { axiosInstance: { post: typeof post } }
    ).axiosInstance = { post };
    return { core, post };
};

/** Исход запроса без необработанного отказа, пока идут поддельные часы. */
const outcomeOf = (request: Promise<{ data: unknown }>) =>
    request.then(
        response => response.data,
        (error: Error) => error,
    );

describe('BitrixCore.request: обязательное чтение и всплеск 500', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('три отказа подряд — четвёртая попытка приносит ответ', async () => {
        const { core, post } = makeCore([
            httpError(500),
            httpError(500),
            httpError(500),
            OK,
        ]);
        const outcome = outcomeOf(
            runAsInteractive('queue:report', () =>
                runAsPatientRead(PAUSES, () =>
                    core.request('crm.deal.get', { id: 1 }),
                ),
            ),
        );
        for (const [index, pauseMs] of PAUSES.entries()) {
            await jest.advanceTimersByTimeAsync(pauseMs - 1);
            expect(post).toHaveBeenCalledTimes(index + 1);
            await jest.advanceTimersByTimeAsync(1);
            expect(post).toHaveBeenCalledTimes(index + 2);
        }
        await expect(outcome).resolves.toEqual(OK);
    });

    it('соседняя работа (запись отчёта) — по-прежнему одна повторная', async () => {
        const { core, post } = makeCore([httpError(500), httpError(500), OK]);
        const outcome = outcomeOf(
            runAsInteractive('queue:report', () =>
                core.request('batch', { cmd: {} }),
            ),
        );
        await jest.advanceTimersByTimeAsync(60_000);
        expect(post).toHaveBeenCalledTimes(2);
        await expect(outcome).resolves.toBeInstanceOf(Error);
    });

    it('отказ по делу (400) чтение не повторяет', async () => {
        const { core, post } = makeCore([httpError(400), OK]);
        const outcome = outcomeOf(
            runAsInteractive('queue:report', () =>
                runAsPatientRead(PAUSES, () =>
                    core.request('crm.deal.get', { id: 1 }),
                ),
            ),
        );
        await jest.advanceTimersByTimeAsync(60_000);
        expect(post).toHaveBeenCalledTimes(1);
        await expect(outcome).resolves.toBeInstanceOf(Error);
    });
});

describe('bitrixRequestProfileOf — сроки и повторы обращения', () => {
    it('без своих пауз — профиль класса как есть', () => {
        for (const callClass of Object.values(BITRIX_CALL_CLASS)) {
            expect(bitrixRequestProfileOf({ callClass })).toBe(
                BITRIX_REQUEST_PROFILES[callClass],
            );
        }
    });

    it('интерактиву добавляет попытки только на 5xx', () => {
        const callClass = BITRIX_CALL_CLASS.interactive;
        expect(
            bitrixRequestProfileOf({ callClass, transientPausesMs: PAUSES }),
        ).toEqual({
            ...BITRIX_REQUEST_PROFILES[callClass],
            transientPausesMs: PAUSES,
            transientRetries: PAUSES.length + 1,
        });
    });

    it('фон терпеливее — его паузы не укорачиваются', () => {
        const callClass = BITRIX_CALL_CLASS.background;
        expect(
            bitrixRequestProfileOf({ callClass, transientPausesMs: PAUSES }),
        ).toBe(BITRIX_REQUEST_PROFILES[callClass]);
        expect(
            runAsBackground('cron', () => runAsPatientRead([], () => 'ok')),
        ).toBe('ok');
    });
});
