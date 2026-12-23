import { AxiosError } from 'axios';
import {
    BITRIX_OPERATION_LIMIT_TEXT,
    BITRIX_OPERATION_LIMIT_TIME_ZONE,
} from './bitrix-operation-limit.const';

const TIME_FORMAT = new Intl.DateTimeFormat('ru-RU', {
    timeZone: BITRIX_OPERATION_LIMIT_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
});

/** «Метод Битрикса занят до 10:15 МСК — повторите позже»; сброс неизвестен — без времени. */
export const bitrixMethodBusyText = (resetAtMs: number | null): string =>
    resetAtMs === null
        ? BITRIX_OPERATION_LIMIT_TEXT.busy
        : BITRIX_OPERATION_LIMIT_TEXT.busyUntil(
              TIME_FORMAT.format(new Date(resetAtMs)),
          );

/** Поля ошибки axios, которые переносятся в BitrixMethodBusyError. */
type AxiosParts = Partial<
    Pick<AxiosError, 'code' | 'config' | 'request' | 'response'>
>;

const axiosPartsOf = (error: unknown): AxiosParts =>
    typeof error === 'object' && error !== null ? (error as AxiosParts) : {};

/**
 * Битрикс закрыл метод по лимиту времени (OPERATION_TIME_LIMIT): повтор
 * сейчас бесполезен. Текст — для людей («Метод Битрикса занят до 10:15
 * МСК — повторите позже»), без кодов.
 *
 * Наследник AxiosError с ответом исходной ошибки: кто разбирает тело
 * (`readBitrixErrorBody`, `isBitrixOperationTimeLimit`, хранилище KPI),
 * видит те же статус и код, что и раньше; исходная ошибка — в `cause`.
 */
export class BitrixMethodBusyError extends AxiosError {
    /** Метод Битрикса, который закрыт. */
    readonly method: string;
    /** Когда метод, вероятно, откроется (мс); неизвестно — null. */
    readonly resetAt: number | null;

    constructor(method: string, resetAt: number | null, source: unknown) {
        const parts = axiosPartsOf(source);
        super(
            bitrixMethodBusyText(resetAt),
            parts.code,
            parts.config,
            parts.request,
            parts.response,
        );
        this.name = 'BitrixMethodBusyError';
        this.method = method;
        this.resetAt = resetAt;
        if (source instanceof Error) this.cause = source;
    }
}
