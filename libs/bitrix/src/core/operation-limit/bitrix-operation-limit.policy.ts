import type { AxiosError } from 'axios';
import type { Logger } from '@nestjs/common';
import { BitrixCallContext, canWaitLong } from '../context/bitrix-call-context';
import {
    isBitrixOperationTimeLimit,
    isBitrixOperationTimeLimitCommand,
    readBitrixOperatingResetAt,
} from '../base/bitrix-response.util';
import { TRANSIENT_BITRIX_STATUSES } from '../base/bitrix-retry.util';
import {
    BITRIX_OPERATING_RESETS,
    BitrixOperatingResetBook,
} from './bitrix-operating-reset.book';
import {
    BITRIX_OPERATION_LIMIT_BUCKET_MS,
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
 * ждал ли уже этот вызов и что делать с пачкой, которую ждать нельзя.
 */
export interface BitrixOperationLimitAttempt {
    context: BitrixCallContext;
    /** Сколько повторов осталось у вызова. */
    retriesLeft: number;
    /** Вызов уже ждал сброса: вторая пауза не положена (всего ≤ 10 минут). */
    waitedForReset: boolean;
    /**
     * Пачка, где не выполнилась ни одна команда, а ждать сброса нельзя:
     * true — отказ `BitrixMethodBusyError` вместо тихого пустого ответа
     * (портал включил место фона, `bitrix_background_lane_enabled`);
     * false (по умолчанию) — ответ как есть, как на проде. На ожидание
     * сброса не влияет: фон ждёт его на всех порталах (задача 13).
     */
    refuseBlockedBatch: boolean;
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
 * (план 22.12.2026, шаг 8; задача 9, пункт 4; задача 13).
 *
 * - Человек ждёт (`isAwaitedByPerson`: интерактив или фон с
 *   `awaitedByPerson`) — без повтора, сразу понятный текст «Метод Битрикса
 *   занят до ЧЧ:ММ МСК».
 * - Действие менеджера (`managerAction`) — ждёт сброса, как фон, даже
 *   если по классу оно интерактив (отчёт «Звонков»): результат обязан дойти.
 * - Прочий фон — на всех порталах одна пауза до сброса окна, если он
 *   известен и не дальше 10 минут, затем повтор; иначе отказ «повторите
 *   позже». Фон, который держит HTTP-соединение (`answersHttpRequest`), не
 *   ждёт: прокси оборвёт ответ раньше. Лестницы 10/30/60 с по закрытому
 *   методу нет, даже если отказ пришёл с 5xx: сброс неизвестен — одна
 *   пауза до границы минутной корзины (на проде такой отказ повторялся).
 * - Пачка, в которой ни одна команда не выполнилась из-за лимита, — так
 *   же: пауза и повтор целиком. Ждать нельзя — на портале с местом фона
 *   отказ `BitrixMethodBusyError` вместо тихого пустого ответа, без
 *   настройки — ответ как есть, как на проде. Частично выполненная пачка
 *   не повторяется (запись не задвоится), её ошибки команд уходят
 *   вызывающему, как раньше.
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
            // В тексте для людей — только известный сброс.
            error: new BitrixMethodBusyError(method, resetAt, error),
            pauseMs: this.pauseMs(
                resetAt ?? this.serverErrorRetryAt(error),
                attempt,
            ),
        };
    }

    /**
     * Сброс неизвестен, а отказ пришёл с 5xx: на проде такой отказ шёл
     * лестницей 5xx и повторялся, и владелец велел его повторять после
     * паузы (23.12.2026). Пауза — до ближайшей границы минутной корзины
     * окна (≤ 61 с с запасом): раньше метод не откроется. С 429 сброс
     * неизвестен — отказ, как и на проде; null — не 5xx.
     */
    private serverErrorRetryAt(error: unknown): number | null {
        const status = (error as AxiosError | null)?.response?.status;
        if (status === undefined || !TRANSIENT_BITRIX_STATUSES.has(status)) {
            return null;
        }
        const bucket = BITRIX_OPERATION_LIMIT_BUCKET_MS;
        return (Math.floor(this.now() / bucket) + 1) * bucket;
    }

    /**
     * Пачка, где ВСЕ команды отказаны по лимиту времени (ни одна не
     * выполнилась — повтор целиком безопасен): пауза до сброса и повтор, а
     * нельзя ждать — отказ (бросать `error`), если его просит портал
     * (`refuseBlockedBatch`). null — не наш случай или ждать нельзя, а
     * отказа портал не просил: ответ как есть, ошибки команд разберёт слой
     * пачки.
     */
    blockedBatch(
        method: string,
        data: unknown,
        body: unknown,
        attempt: BitrixOperationLimitAttempt,
    ): BitrixOperationLimitFailure | null {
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
        // Ждать нельзя, а отказа портал не просил — как на проде: ответ как
        // есть, без исключения.
        if (pauseMs === null && !attempt.refuseBlockedBatch) return null;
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
        // Сначала ошибки: у удачной пачки их нет, и команды разбирать незачем
        // (разбор идёт на каждую пачку всех порталов).
        const errors = new Map(batchEntries(batch.result_error));
        if (errors.size === 0) return null;
        const methods = batchCommandMethods(data);
        if (methods.size === 0) return null;
        for (const key of methods.keys()) {
            if (!isBitrixOperationTimeLimitCommand(errors.get(key))) {
                return null;
            }
        }
        return [...new Set(methods.values())];
    }

    /**
     * Пауза до сброса — на всех порталах, независимо от места фона: только
     * работе, которой можно долго ждать (`canWaitLong`: фон, которого никто
     * не ждёт, и действие менеджера; HTTP-соединение не держат), один раз на
     * вызов, пока остались повторы, и не дальше 10 минут.
     */
    private pauseMs(
        resetAt: number | null,
        attempt: BitrixOperationLimitAttempt,
    ): number | null {
        const mayWait =
            !attempt.waitedForReset &&
            attempt.retriesLeft > 0 &&
            canWaitLong(attempt.context);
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
