import type { Logger } from '@nestjs/common';
import {
    BitrixCallContext,
    isAwaitedByPerson,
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

/**
 * Попытка вызова глазами политики: кто ждёт, сколько повторов осталось,
 * включено ли ожидание сброса на портале и ждал ли уже этот вызов.
 */
export interface BitrixOperationLimitAttempt {
    context: BitrixCallContext;
    /** Сколько повторов осталось у вызова. */
    retriesLeft: number;
    /**
     * Портал включил место фона (`bitrix_background_lane_enabled`): фон
     * ждёт сброса окна, пачка без единой выполненной команды — отказ.
     * Выключено (по умолчанию) — как раньше: одиночный вызов — отказ сразу
     * (только текст понятнее), пачка — ответ как есть.
     */
    enabled: boolean;
    /** Вызов уже ждал сброса: вторая пауза не положена (всего ≤ 10 минут). */
    waitedForReset: boolean;
}

/** Решение по лимиту времени метода: ждать сброса и повторить или отказ. */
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
 * - Человек ждёт (`isAwaitedByPerson`: интерактив или фон с
 *   `awaitedByPerson`) — без повтора, сразу понятный текст «Метод Битрикса
 *   занят до ЧЧ:ММ МСК».
 * - Прочий фон на портале с местом фона — одна пауза до сброса окна, если
 *   он известен и не дальше 10 минут, затем повтор; иначе отказ «повторите
 *   позже». Фон, который держит HTTP-соединение (`answersHttpRequest`), не
 *   ждёт: прокси оборвёт ответ раньше. Лестницы 10/30/60 с по закрытому
 *   методу нет.
 * - Пачка, в которой ни одна команда не выполнилась из-за лимита, на
 *   портале с местом фона — так же, а без паузы — отказ
 *   `BitrixMethodBusyError` вместо тихого пустого ответа; частично
 *   выполненная пачка не повторяется (запись не задвоится), её ошибки
 *   команд уходят вызывающему, как раньше.
 * - Без настройки портала поведение прежнее: отказ сразу, пачка как есть.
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
        attempt: BitrixOperationLimitAttempt,
    ): BitrixOperationLimitFailure | null {
        if (!isBitrixOperationTimeLimit(error)) return null;
        const body = (error as { response?: { data?: unknown } }).response
            ?.data;
        const resetAt =
            this.future(readBitrixOperatingResetAt(body)) ??
            this.book.upcoming(this.host.domain, method, this.now());
        return {
            error: new BitrixMethodBusyError(method, resetAt, error),
            pauseMs: this.pauseMs(resetAt, attempt),
        };
    }

    /**
     * Пачка, где ВСЕ команды отказаны по лимиту времени (ни одна не
     * выполнилась — повтор целиком безопасен), на портале с местом фона:
     * пауза до сброса и повтор, а нельзя ждать — отказ (бросать `error`).
     * null — не наш случай или настройка выключена: ответ как есть, ошибки
     * команд разберёт слой пачки.
     */
    blockedBatch(
        method: string,
        data: unknown,
        body: unknown,
        attempt: BitrixOperationLimitAttempt,
    ): BitrixOperationLimitFailure | null {
        if (!attempt.enabled) return null;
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
        const pauseMs = this.pauseMs(resetAt, attempt);
        this.host.logger.warn(
            `Bitrix [batch] ${this.host.domain}: все команды отказаны по ` +
                `лимиту времени метода (${blocked.join(', ')}) — ` +
                (pauseMs === null
                    ? 'отказ «повторите позже»'
                    : `пачка повторится после сброса через ${Math.ceil(pauseMs / 1000)} с`),
        );
        return {
            error: new BitrixMethodBusyError(blocked.join(', '), resetAt, null),
            pauseMs,
        };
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

    /**
     * Пауза до сброса: только на портале с местом фона, только фону,
     * которого никто не ждёт и который не держит HTTP-соединение, один раз
     * на вызов и не дальше 10 минут.
     */
    private pauseMs(
        resetAt: number | null,
        attempt: BitrixOperationLimitAttempt,
    ): number | null {
        const { context } = attempt;
        const mayWait =
            attempt.enabled &&
            !attempt.waitedForReset &&
            attempt.retriesLeft > 0 &&
            !isAwaitedByPerson(context) &&
            context.answersHttpRequest !== true;
        if (!mayWait || resetAt === null) return null;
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
