import type { Logger } from '@nestjs/common';
import { finiteTemperature } from '@lib/vibecode/chat-temperature.util';
import { describeLlmError, llmErrorStatus } from './llm-error.util';
import type { LlmProviderCode } from './structured-llm.types';

/**
 * HTTP-коды отказа параметра запроса: 400 (OpenAI и совместимые) и 422
 * (валидация тела у vLLM, FastAPI-обёрток). 5xx, таймаут и прочее — не
 * отказ параметра, а обычный сбой поставщика.
 */
const PARAMETER_REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 422]);
const TEMPERATURE_WORD = /temperature/i;

/**
 * Отказ поставщика принять температуру: HTTP 400 или 422, и в тексте ошибки
 * есть слово temperature в любом регистре («Unsupported parameter:
 * 'temperature'…» у рассуждающих моделей OpenAI). Прочие 400/422 (схема,
 * размер контекста) — не про температуру: повтор без неё их не лечит.
 */
export function isTemperatureRefusal(error: unknown): boolean {
    const status = llmErrorStatus(error);
    const text = error instanceof Error ? error.message : String(error);
    return (
        status !== null &&
        PARAMETER_REFUSAL_STATUSES.has(status) &&
        TEMPERATURE_WORD.test(text)
    );
}

/** Кому уходит запрос: поставщик и модель — ключ памяти отказов. */
export interface LlmTemperatureTarget {
    provider: LlmProviderCode;
    /**
     * Модель (у OpenAI-совместимого — вместе с адресом endpoint'а: одно
     * имя модели у разных сервисов — разные модели).
     */
    model: string;
}

/** Ответ поставщика и температура, с которой он получен (не задана — без неё). */
export interface LlmTemperatureSent<T> {
    value: T;
    temperature?: number;
}

/**
 * Температура у сорвавшегося вызова — для строки сбоя и замера журнала:
 * при включённой температуре сбой из-за параметра отличается от обычного.
 */
export interface LlmTemperatureAttempt {
    /** Температура, с которой ушёл запрос. */
    temperature: number;
    /**
     * Поставщик отказал параметру, и сорвался уже повтор без него (ошибка —
     * повтора). false — сорвался сам запрос с температурой.
     */
    refused: boolean;
}

/** Ошибки вызовов, ушедших с температурой: ошибка → что было с температурой. */
const attempts = new WeakMap<object, LlmTemperatureAttempt>();

/** Пометить ошибку: вызов ушёл с температурой (не-объект пометить нельзя — пропуск). */
function markAttempt(error: unknown, attempt: LlmTemperatureAttempt): void {
    if (typeof error === 'object' && error !== null) {
        attempts.set(error, attempt);
    }
}

/** Ушла ли температура с сорвавшимся вызовом; null — нет (или ошибка не наша). */
export function temperatureAttemptOf(
    error: unknown,
): LlmTemperatureAttempt | null {
    return typeof error === 'object' && error !== null
        ? (attempts.get(error) ?? null)
        : null;
}

/**
 * Температура в запросе с откатом (01.12.2026). Часть моделей параметр не
 * принимает и отвечает 400 или 422 со словом temperature. Тогда тот же
 * запрос один раз повторяется без температуры, и в журнал уходит одно
 * предупреждение. Если повтор удался — «поставщик + модель + значение»
 * запоминается до перезапуска процесса, это значение туда больше не шлётся
 * (другое значение — пробуется: отказ на 0 не отключает 0.2 после правки
 * настройки). Повтор тоже сорвался — ничего не запоминается (отказ мог быть
 * не про температуру), наверх уходит ошибка повтора.
 *
 * Откат живёт внутри адаптера: до шлюза отказ не доходит, поэтому он не
 * считается сбоем поставщика в предохранителе, не уводит вызов к запасному
 * и не поднимает тревогу «отказали все». Проверка шлюза перед отправкой
 * (пауза, замок пробы) зовётся адаптером один раз — до первого запроса;
 * повтор идёт в том же слоте. Ошибка вызова, ушедшего с температурой,
 * помечается (temperatureAttemptOf) — журнал сбоя покажет температуру.
 *
 * Не @Injectable: память — поле адаптера-синглтона, как память размеров.
 */
export class LlmTemperatureSupport {
    /** «поставщик|модель|температура», отказавшие температуре. */
    private readonly refused = new Set<string>();

    constructor(private readonly logger: Pick<Logger, 'warn'>) {}

    /** Принимает ли поставщик с моделью это значение (не отказывал в этом процессе). */
    accepts(target: LlmTemperatureTarget, temperature: number): boolean {
        return !this.refused.has(keyOf(target, temperature));
    }

    /**
     * Отправка с температурой, если она задана конечным числом и поставщик
     * этому значению не отказывал; отказ — один повтор без неё. `send(undefined)`
     * — запрос без поля temperature (тело как без настройки).
     */
    async send<T>(
        target: LlmTemperatureTarget,
        temperature: number | undefined,
        send: (temperature: number | undefined) => Promise<T>,
    ): Promise<LlmTemperatureSent<T>> {
        const wanted = finiteTemperature(temperature);
        if (wanted === undefined || !this.accepts(target, wanted)) {
            return { value: await send(undefined) };
        }
        try {
            return { value: await send(wanted), temperature: wanted };
        } catch (error) {
            if (!isTemperatureRefusal(error)) {
                markAttempt(error, { temperature: wanted, refused: false });
                throw error;
            }
            return this.retryWithout(target, wanted, error, send);
        }
    }

    /** Повтор без температуры после отказа; удался — запомнить значение. */
    private async retryWithout<T>(
        target: LlmTemperatureTarget,
        wanted: number,
        refusal: unknown,
        send: (temperature: number | undefined) => Promise<T>,
    ): Promise<LlmTemperatureSent<T>> {
        const head =
            `LLM ${target.provider} (${target.model}) отказал temperature=${wanted} ` +
            `(${describeLlmError(refusal)}) — запрос повторён без неё`;
        try {
            const value = await send(undefined);
            this.refused.add(keyOf(target, wanted));
            this.logger.warn(
                `${head}; до перезапуска это значение туда не шлётся`,
            );
            return { value };
        } catch (error) {
            markAttempt(error, { temperature: wanted, refused: true });
            this.logger.warn(
                `${head}, но повтор тоже не удался (${describeLlmError(error)}) — отказ не запомнен`,
            );
            throw error;
        }
    }
}

const keyOf = (target: LlmTemperatureTarget, temperature: number): string =>
    `${target.provider}|${target.model}|${temperature}`;
