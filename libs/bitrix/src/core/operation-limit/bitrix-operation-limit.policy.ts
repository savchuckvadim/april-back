import type { Logger } from '@nestjs/common';
import {
    BITRIX_CALL_CLASS,
    BitrixCallContext,
} from '../context/bitrix-call-context';
import {
    isBitrixOperationTimeLimit,
    isBitrixOperationTimeLimitCommand,
    readBitrixOperatingResetAt,
} from '../base/bitrix-response.util';
import {
    BITRIX_OPERATING_RESETS,
    BitrixOperatingResetBook,
} from './bitrix-operating-reset.book';
import {
    BITRIX_OPERATION_LIMIT_MAX_WAIT_MS,
    BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
} from './bitrix-operation-limit.const';
import { failOpen } from '../failure/fail-open.util';
import { BitrixMethodBusyError } from './bitrix-method-busy.error';
import {
    batchCommandMethods,
    batchEntries,
    batchResultOf,
} from './bitrix-batch-body.util';

/** Что нужно политике от экземпляра Битрикса (BitrixCore). */
export interface BitrixOperationLimitHost {
    readonly domain: string;
    readonly logger: Pick<Logger, 'warn'>;
}

/** Одиночный вызов упал с OPERATION_TIME_LIMIT. */
export interface BitrixOperationLimitFailure {
    /** Ошибка с текстом для людей — её и бросать. */
    error: BitrixMethodBusyError;
    /** Пауза до сброса перед повтором; null — повтора не будет. */
    pauseMs: number | null;
}

/**
 * Лимит времени метода (OPERATION_TIME_LIMIT) — отдельный вид сбоя
 * (план 22.12.2026, шаг 8; задача 9, пункт 4).
 *
 * - Человек ждёт (`interactive` или фон с `awaitedByPerson`) — без повтора,
 *   сразу понятный текст «Метод Битрикса занят до ЧЧ:ММ МСК».
 * - Прочий фон — пауза до сброса окна, если он известен и не дальше
 *   10 минут, затем повтор; иначе отказ «повторите позже». Лестницы
 *   10/30/60 с по закрытому методу больше нет.
 * - Пачка, в которой ни одна команда не выполнилась из-за лимита, —
 *   так же; частично выполненная пачка не повторяется (запись не
 *   задвоится), её ошибки команд уходят вызывающему, как раньше.
 *
 * Момент сброса — из ответа-отказа, а нет его там — из книги сбросов
 * (последний удачный ответ того же метода портала, как велит документация).
 * Не @Injectable: создаётся на экземпляр Битрикса.
 */
export class BitrixOperationLimitPolicy {
    constructor(
        private readonly host: BitrixOperationLimitHost,
        private readonly book: BitrixOperatingResetBook = BITRIX_OPERATING_RESETS,
        private readonly now: () => number = Date.now,
    ) {}

    /**
     * Удачный ответ: запомнить моменты сброса — у пачки по методам команд.
     * Вспомогательный шаг: его сбой исход вызова не меняет.
     */
    noteResponse(method: string, data: unknown, body: unknown): void {
        failOpen(() => {
            const batch = batchResultOf(method, body);
            if (!batch) {
                this.remember(method, readBitrixOperatingResetAt(body));
                return;
            }
            const methods = batchCommandMethods(data);
            for (const [key, time] of batchEntries(batch.result_time)) {
                const command = methods.get(key);
                if (command) {
                    this.remember(
                        command,
                        readBitrixOperatingResetAt({ time }),
                    );
                }
            }
        }, undefined);
    }

    /** Одиночный вызов упал: лимит времени — решение; иной сбой — null. */
    onFailure(
        method: string,
        error: unknown,
        context: BitrixCallContext,
        retriesLeft: number,
    ): BitrixOperationLimitFailure | null {
        if (!isBitrixOperationTimeLimit(error)) return null;
        const body = (error as { response?: { data?: unknown } }).response
            ?.data;
        const resetAt =
            this.future(readBitrixOperatingResetAt(body)) ??
            this.book.upcoming(this.host.domain, method, this.now());
        return {
            error: new BitrixMethodBusyError(method, resetAt, error),
            pauseMs: this.pauseMs(resetAt, context, retriesLeft),
        };
    }

    /**
     * Пачка, где ВСЕ команды отказаны по лимиту времени (ни одна не
     * выполнилась — повтор целиком безопасен): пауза до сброса перед
     * повтором; null — вернуть ответ как есть (ошибки команд разберёт
     * слой пачки).
     */
    blockedBatchPauseMs(
        method: string,
        data: unknown,
        body: unknown,
        context: BitrixCallContext,
        retriesLeft: number,
    ): number | null {
        const blocked = failOpen(
            () => this.blockedBatchMethods(method, data, body),
            null,
        );
        if (!blocked) return null;
        const now = this.now();
        const resets = blocked
            .map(command => this.book.upcoming(this.host.domain, command, now))
            .filter((reset): reset is number => reset !== null);
        // Сброс известен не у всех закрытых методов — когда откроется
        // пачка, неизвестно.
        const resetAt =
            resets.length === blocked.length ? Math.max(...resets) : null;
        const pauseMs = this.pauseMs(resetAt, context, retriesLeft);
        if (pauseMs !== null) {
            this.host.logger.warn(
                `Bitrix [batch] ${this.host.domain}: все команды отказаны по ` +
                    `лимиту времени метода (${blocked.join(', ')}) — пачка ` +
                    `повторится после сброса через ${Math.ceil(pauseMs / 1000)} с`,
            );
        }
        return pauseMs;
    }

    /** Методы команд пачки, если отказаны все её команды; иначе null. */
    private blockedBatchMethods(
        method: string,
        data: unknown,
        body: unknown,
    ): string[] | null {
        const batch = batchResultOf(method, body);
        if (!batch) return null;
        const methods = batchCommandMethods(data);
        const errors = new Map(batchEntries(batch.result_error));
        if (methods.size === 0 || errors.size === 0) return null;
        for (const key of methods.keys()) {
            if (!isBitrixOperationTimeLimitCommand(errors.get(key))) {
                return null;
            }
        }
        return [...new Set(methods.values())];
    }

    /** Пауза до сброса: только фону, которого никто не ждёт, и не дальше 10 минут. */
    private pauseMs(
        resetAt: number | null,
        context: BitrixCallContext,
        retriesLeft: number,
    ): number | null {
        const personWaits =
            context.callClass === BITRIX_CALL_CLASS.interactive ||
            context.awaitedByPerson === true;
        if (personWaits || retriesLeft <= 0 || resetAt === null) return null;
        const pause = Math.max(
            0,
            resetAt - this.now() + BITRIX_OPERATION_LIMIT_RESET_MARGIN_MS,
        );
        return pause <= BITRIX_OPERATION_LIMIT_MAX_WAIT_MS ? pause : null;
    }

    private remember(method: string, resetAt: number | null): void {
        if (resetAt !== null) {
            this.book.remember(this.host.domain, method, resetAt);
        }
    }

    /** Момент в будущем; прошедший — null. */
    private future(resetAt: number | null): number | null {
        return resetAt !== null && resetAt > this.now() ? resetAt : null;
    }
}
