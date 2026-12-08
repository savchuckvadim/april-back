/**
 * Cloud.ru Evolution Foundation Models — модели в российском облаке Сбера за
 * OpenAI-совместимым API. Адрес и модель по умолчанию — одно место правды
 * для запасного поставщика разборов (`envEndpointOf` в @lib/llm-gateway),
 * модели «cloudru» контура резюме (`CloudRuProvider` в @lib/ai-rag) и
 * настройки «Модель Cloud.ru» в админке (@lib/vendor-settings).
 */

export const CLOUDRU_HOST = 'foundation-models.api.cloud.ru';

/**
 * OpenAI-совместимый корень Cloud.ru: `/chat/completions`, `/embeddings`,
 * `/audio/transcriptions`.
 */
export const CLOUDRU_DEFAULT_BASE_URL = `https://${CLOUDRU_HOST}/v1`;

/**
 * Модель по умолчанию — имя из примера вызова в консоли Cloud.ru (автор/модель).
 * Каталог меняется: прежнюю Qwen/Qwen3-235B-A22B-Instruct-2507 убрали, и
 * каждый вызов получал HTTP 503 с пустым телом (01.12.2026). Живое имя без
 * выкладки задаётся настройкой «Модель Cloud.ru» (CLOUDRU_MODEL).
 */
export const CLOUDRU_DEFAULT_MODEL = 'ai-sage/GigaChat3.5-432B-A28B';

/**
 * Распознавание речи Cloud.ru — тем же ключом, что и модели. В каталоге
 * одна модель «Audio-to-Text»; по тарифу 03.12.2026 — 0,0061 ₽ за секунду
 * записи (0,37 ₽ за минуту). Другое имя без выкладки задаётся настройкой
 * «Модель распознавания Cloud.ru» (CLOUDRU_WHISPER_MODEL).
 */
export const CLOUDRU_DEFAULT_WHISPER_MODEL = 'openai/whisper-large-v3';

/** Имя настройки модели распознавания Cloud.ru (она же переменная окружения). */
export const CLOUDRU_WHISPER_MODEL_KEY = 'CLOUDRU_WHISPER_MODEL';
