/**
 * Контракт шлюза структурных LLM-вызовов (план
 * ai/tasks/2026-10-28-ai-provider-resilience-plan.md — «страховой полис»
 * из плана эвакуации 24.08.2026): «системный промпт + контент + strict
 * JSON-схема» уходят тому провайдеру, который сейчас жив и настроен.
 * Потребители (классификация, глубокий разбор, фокусы, ревизор, сверка)
 * провайдера не знают — только шлюз.
 */

/**
 * Провайдеры: VibeCode Битрикса, любой OpenAI-совместимый endpoint и модели
 * оркестратора контура 1 (`ai-rag`: GigaChat, Cloud.ru, Ollama, OpenAI через
 * схему в промпте — третий эшелон, в порядок по умолчанию не входит).
 */
export const LLM_PROVIDER_CODES = [
    'vibecode',
    'openai-compatible',
    'ai-rag',
] as const;
export type LlmProviderCode = (typeof LLM_PROVIDER_CODES)[number];

export const isLlmProviderCode = (value: unknown): value is LlmProviderCode =>
    typeof value === 'string' &&
    (LLM_PROVIDER_CODES as readonly string[]).includes(value);

/**
 * Как провайдер записывается в колонку `provider` таблицы ais. У VibeCode
 * исторический код `bitrix-vibecode` — отчёты и выборки по нему не рвём.
 */
export const LLM_PROVIDER_AIS_CODE = {
    vibecode: 'bitrix-vibecode',
    'openai-compatible': 'openai-compatible',
    'ai-rag': 'ai-rag',
} as const satisfies Record<LlmProviderCode, string>;

/** Опции вызова. */
export interface StructuredLlmOptions {
    /**
     * Имя модели VibeCode из настроек портала (deepAnalysisModel).
     * Запасной провайдер его игнорирует — у него своя модель из endpoint'а.
     */
    model?: string;
    /**
     * Не слать тревогу «ПОПЫТКИ ИСЧЕРПАНЫ», если не ответил никто: её решит
     * вызывающий (16.11.2026). Фокус-разбор повторяет одиночный сорвавшийся
     * проход — тревога нужна, только когда повтора не будет; тогда её шлёт
     * StructuredLlmGateway.reportExhausted. Ошибка бросается как обычно.
     */
    deferExhaustedAlert?: boolean;
}

export interface StructuredLlmRequest extends StructuredLlmOptions {
    /** Домен портала: ключи и endpoint'ы — пер-портальные. */
    domain: string;
    systemPrompt: string;
    userContent: string;
    /** Имя схемы (`call_focus_form`, `call_classification`) — в теле запроса и в логах. */
    schemaName: string;
    schema: Record<string, unknown>;
    /**
     * Явный порядок провайдеров для этого вызова вместо настройки портала и
     * общего порядка: ручка «любой промпт» в админке и проверки одного
     * провайдера. Пусто или не задано — как обычно.
     */
    providers?: readonly LlmProviderCode[];
    /**
     * Температура выборки модели (01.12.2026: два одинаковых прогона без
     * неё разошлись в 20 % вердиктов). Не задана — шлюз берёт настройку
     * портала `llmTemperature`; нет и её — параметр не шлётся, тело запроса
     * прежнее. Не конечное число адаптеры не шлют. Поставщик, отказавший
     * значению (400/422 со словом temperature) и ответивший на повтор без
     * него, до перезапуска получает запросы без этого значения — см.
     * LlmTemperatureSupport.
     */
    temperature?: number;
}

/** Расход одного вызова; null — провайдер поле не вернул. */
export interface StructuredLlmUsage {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
}

/** Ответ: разобранный JSON по схеме, расход, фактическая модель и кто ответил. */
export interface StructuredLlmResponse {
    result: unknown;
    usage: StructuredLlmUsage;
    model: string | null;
    provider: LlmProviderCode;
    /**
     * Сколько вызов ждал свободного слота у адаптера перед отправкой запроса
     * (ограничитель одновременных запросов: на ключ портала и общий на
     * процесс — у VibeCode), мс. Входит в замер шлюза вокруг
     * `adapter.complete`, поэтому журнал вызова пишет его отдельно и
     * вычитает из времени ответа. Не задано — адаптер очереди не держит.
     */
    queueMs?: number;
    /**
     * Температура, с которой ушёл запрос, получивший этот ответ. Не задано —
     * ответ получен без неё: её не просили, поставщик её не принимает
     * (отказал раньше) или отказал сейчас и запрос повторён без неё.
     */
    temperature?: number;
}

/**
 * Проверка шлюза прямо перед отправкой запроса (11.11.2026). КАЖДЫЙ адаптер
 * зовёт её у самой отправки; адаптер с очередью (VibeCode) — когда дождался
 * слота. Шлюз проверяет в ней паузу предохранителя (поставщик мог встать на
 * паузу, пока вызов ждал) и берёт замок пробного вызова; не пускает —
 * `beforeSend` бросает LlmProviderPausedError, запрос не уходит, слот
 * освобождается. Ещё она отмечает момент отправки — журнал сбоя отделяет
 * ожидание очереди от молчания поставщика.
 */
export interface LlmSendGuard {
    beforeSend(): Promise<void>;
}

/** Адаптер провайдера: настроен ли он для домена и сам вызов. */
export interface StructuredLlmAdapter {
    readonly code: LlmProviderCode;
    /** Почему провайдер нельзя использовать для домена (нет ключа, нет endpoint'а); null — настроен. */
    configurationIssue(domain: string): Promise<string | null>;
    /**
     * Знает ли адаптер заранее, что этот запрос поставщик не примет по
     * размеру (в последний час уже отказал на таком же или меньшем — HTTP
     * 413). true — шлюз к поставщику не обращается: запрос не пройдёт,
     * сколько ни повторяй. Не задано — адаптер размеры не помнит.
     */
    rejectsBySize?(request: StructuredLlmRequest): Promise<boolean>;
    complete(
        request: StructuredLlmRequest,
        guard?: LlmSendGuard,
    ): Promise<StructuredLlmResponse>;
}
