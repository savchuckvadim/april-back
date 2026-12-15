/**
 * Отказы Битрикса, которые не делают день «сломанным»: лимит времени
 * метода (временный — повторить позже) и недоступный источник (нет прав
 * или тарифа на телефонию — до конца ночи не пробовать). Плюс проверка
 * `time.operating` в ответах фоновых выгрузок.
 */
import {
    isBitrixAccessDenied,
    readBitrixErrorBody,
    readBitrixTime,
} from '@lib/bitrix';
import {
    DAY_STORE_BITRIX_OPERATING_LIMIT_SEC,
    DAY_STORE_BITRIX_RESET_WAIT_MAX_MS,
} from '../constants/day-store.const';

/** Лимит времени метода Битрикса — повторить позже. */
export class DayStoreRetryLaterError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DayStoreRetryLaterError';
    }
}

/** Код ошибки Битрикса «лимит времени метода». */
const OPERATION_TIME_LIMIT = 'OPERATION_TIME_LIMIT';

/** Коды «источник недоступен порталу»: права, тариф, нет метода, скоуп. */
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
    'ACCESS_DENIED',
    'FEATURE_NOT_AVAILABLE_ON_CURRENT_PLAN',
    'ERROR_METHOD_NOT_FOUND',
    'insufficient_scope',
]);

export const DAY_STORE_BITRIX_FAILURE = {
    retryLater: 'retry-later',
    unavailable: 'unavailable',
} as const;
export type DayStoreBitrixFailure =
    (typeof DAY_STORE_BITRIX_FAILURE)[keyof typeof DAY_STORE_BITRIX_FAILURE];

/** Отказ — временный или «нет доступа»; иначе null (настоящая ошибка дня). */
export function classifyBitrixFailure(
    error: unknown,
): DayStoreBitrixFailure | null {
    if (error instanceof DayStoreRetryLaterError) {
        return DAY_STORE_BITRIX_FAILURE.retryLater;
    }
    const { code } = readBitrixErrorBody(error);
    if (code === OPERATION_TIME_LIMIT)
        return DAY_STORE_BITRIX_FAILURE.retryLater;
    if ((code && UNAVAILABLE_CODES.has(code)) || isBitrixAccessDenied(error)) {
        return DAY_STORE_BITRIX_FAILURE.unavailable;
    }
    return null;
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/** Момент сброса окна лимита из ответа (unix-секунды); нет — null. */
function resetAtOf(body: unknown): number | null {
    if (typeof body !== 'object' || body === null) return null;
    const time = (body as { time?: unknown }).time;
    if (typeof time !== 'object' || time === null) return null;
    const value = Number(
        (time as { operating_reset_at?: unknown }).operating_reset_at,
    );
    return Number.isFinite(value) && value > 0 ? value * 1000 : null;
}

/**
 * Проверка ответа метода: `time.operating` выше порога — фоновая загрузка
 * (`wait`) ждёт сброса окна (не дольше 10 минут), иначе — «повторить
 * позже». Часы — параметр (тесты).
 */
export function bitrixOperatingGuard(
    method: string,
    wait: boolean,
    now: () => number = Date.now,
    pause: (ms: number) => Promise<void> = sleep,
): (body: unknown) => Promise<void> {
    return async body => {
        const operating = readBitrixTime(body, 'operating');
        if (
            operating === null ||
            operating <= DAY_STORE_BITRIX_OPERATING_LIMIT_SEC
        ) {
            return;
        }
        const resetAt = resetAtOf(body);
        const waitMs = resetAt === null ? null : resetAt - now() + 1_000;
        if (
            wait &&
            waitMs !== null &&
            waitMs <= DAY_STORE_BITRIX_RESET_WAIT_MAX_MS
        ) {
            if (waitMs > 0) await pause(waitMs);
            return;
        }
        throw new DayStoreRetryLaterError(
            `${method}: метод отработал ${operating} с в окне лимита Битрикса — повторить позже`,
        );
    };
}
