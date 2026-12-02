import type { Logger } from '@nestjs/common';
import { finiteTemperature } from '@lib/vibecode/chat-temperature.util';
import { describeLlmError, llmErrorStatus } from './llm-error.util';
import type { LlmProviderCode } from './structured-llm.types';

/** HTTP-код отказа параметра запроса. */
const HTTP_BAD_REQUEST = 400;
const TEMPERATURE_WORD = /temperature/i;

/**
 * Отказ поставщика принять температуру: HTTP 400, и в тексте ошибки есть
 * слово temperature («Unsupported parameter: 'temperature'…» у
 * рассуждающих моделей OpenAI). Прочие 400 (схема, размер контекста) —
 * не про температуру: повтор без неё их не лечит.
 */
export function isTemperatureRefusal(error: unknown): boolean {
    const text = error instanceof Error ? error.message : String(error);
    return (
        llmErrorStatus(error) === HTTP_BAD_REQUEST &&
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
 * Температура в запросе с откатом (01.12.2026). Часть моделей параметр не
 * принимает и отвечает 400 со словом temperature. Тогда тот же запрос один
 * раз повторяется без температуры, в журнал уходит одно предупреждение, а
 * поставщик с моделью запоминается до перезапуска процесса — туда
 * температура больше не шлётся.
 *
 * Откат живёт внутри адаптера: до шлюза отказ не доходит, поэтому он не
 * считается сбоем поставщика в предохранителе, не уводит вызов к запасному
 * и не поднимает тревогу «отказали все». Проверка шлюза перед отправкой
 * (пауза, замок пробы) зовётся адаптером один раз — до первого запроса;
 * повтор идёт в том же слоте.
 *
 * Не @Injectable: память — поле адаптера-синглтона, как память размеров.
 */
export class LlmTemperatureSupport {
    /** «поставщик|модель», отказавшие температуре. */
    private readonly refused = new Set<string>();

    constructor(private readonly logger: Pick<Logger, 'warn'>) {}

    /** Принимает ли поставщик с моделью температуру (не отказывал в этом процессе). */
    accepts(target: LlmTemperatureTarget): boolean {
        return !this.refused.has(keyOf(target));
    }

    /**
     * Отправка с температурой, если она задана конечным числом и поставщик
     * ей не отказывал; отказ — один повтор без неё. `send(undefined)` —
     * запрос без поля temperature (тело как без настройки).
     */
    async send<T>(
        target: LlmTemperatureTarget,
        temperature: number | undefined,
        send: (temperature: number | undefined) => Promise<T>,
    ): Promise<LlmTemperatureSent<T>> {
        const wanted = finiteTemperature(temperature);
        if (wanted === undefined || !this.accepts(target)) {
            return { value: await send(undefined) };
        }
        try {
            return { value: await send(wanted), temperature: wanted };
        } catch (error) {
            if (!isTemperatureRefusal(error)) throw error;
            this.refused.add(keyOf(target));
            this.logger.warn(
                `LLM ${target.provider} (${target.model}) не принимает temperature=${wanted} ` +
                    `(${describeLlmError(error)}) — запрос повторён без неё, ` +
                    'до перезапуска температура туда не шлётся',
            );
            return { value: await send(undefined) };
        }
    }
}

const keyOf = (target: LlmTemperatureTarget): string =>
    `${target.provider}|${target.model}`;
