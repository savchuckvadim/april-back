import { LlmUnavailableError } from '@lib/llm-gateway';

/**
 * Подставные шлюз модели и Redis для тестов ConversationSourceService:
 * настоящих запросов нет. По тексту запроса к модели видно, какую пару
 * записей спросили (в тексте записи есть её номер, «№2»).
 */

export const USAGE = {
    promptTokens: 100,
    completionTokens: 20,
    totalTokens: 120,
};

/** Вызов подставного шлюза: что в него пришло. */
export interface ModelCall {
    system: string;
    user: string;
    schemaName: string;
    domain: string;
    options: { model?: string; deferExhaustedAlert?: boolean } | undefined;
}

/** Ответ шлюза или сбой (исключение); `index` — номер вызова по порядку, с 1. */
export type ModelHandler = (call: ModelCall, index: number) => unknown;

/** Ответ модели на «это продолжение?». */
export const verdict = (
    continuation: boolean,
    confidence: 'high' | 'low' = 'high',
) => ({ continuation, confidence, reason: 'по тексту видно' });

/** Какую пару записей спросили: номера из текстов запроса («№1» и «№2»). */
export function pairOf(call: ModelCall): [number, number] {
    const ids = [...call.user.matchAll(/№(\d+)/g)].map(match =>
        Number(match[1]),
    );

    return [ids[0], ids[ids.length - 1]];
}

/** Ответы по парам: подтверждены только перечисленные («1-2»), остальные — «нет». */
export const confirmedPairs =
    (pairs: readonly string[]): ModelHandler =>
    call =>
        verdict(pairs.includes(pairOf(call).join('-')));

/** Всегда «да» уверенно. */
export const alwaysYes: ModelHandler = () => verdict(true);

/** Временный сбой поставщика (isRetryableLlmError — истина). */
export const transientError = (): LlmUnavailableError =>
    new LlmUnavailableError(
        'сервер ответил 503',
        [{ provider: 'vibecode', transient: true }],
        'vibecode',
    );

/** Постоянный сбой (неверный ключ): повторять незачем. */
export const permanentError = (): LlmUnavailableError =>
    new LlmUnavailableError(
        'неверный ключ',
        [{ provider: 'vibecode', transient: false }],
        'vibecode',
    );

/** Подставной шлюз: журнал вызовов и счётчик тревог. */
export function fakeGateway(handler: ModelHandler = alwaysYes) {
    const calls: ModelCall[] = [];
    const structuredCompletionWithUsage = jest.fn(
        (
            system: string,
            user: string,
            schemaName: string,
            _schema: Record<string, unknown>,
            domain: string,
            options?: ModelCall['options'],
        ): Promise<unknown> => {
            const call: ModelCall = {
                system,
                user,
                schemaName,
                domain,
                options,
            };
            calls.push(call);
            const index = calls.length;

            // Сбой обработчика (исключение) становится отказом промиса.
            return Promise.resolve().then(() => ({
                result: handler(call, index),
                usage: USAGE,
                model: 'bitrix/test',
                provider: 'vibecode',
            }));
        },
    );
    const reportExhausted = jest.fn().mockResolvedValue(undefined);

    return {
        gateway: { structuredCompletionWithUsage, reportExhausted },
        calls,
        reportExhausted,
    };
}

/** Подставной Redis: словарь; `failing` — каждое обращение падает. */
export function fakeRedis(failing = false) {
    const store = new Map<string, { value: string; ttlSec: number }>();
    const client = {
        get: jest.fn((key: string): Promise<string | null> => {
            if (failing) return Promise.reject(new Error('Redis недоступен'));

            return Promise.resolve(store.get(key)?.value ?? null);
        }),
        set: jest.fn(
            (
                key: string,
                value: string,
                _mode: string,
                ttlSec: number,
            ): Promise<'OK'> => {
                if (failing) {
                    return Promise.reject(new Error('Redis недоступен'));
                }
                store.set(key, { value, ttlSec });

                return Promise.resolve('OK');
            },
        ),
        del: jest.fn().mockResolvedValue(1),
    };

    return { redis: { getClient: () => client }, client, store };
}

/** Подставной Redis, как его возвращает fakeRedis. */
export type FakeRedis = ReturnType<typeof fakeRedis>;
