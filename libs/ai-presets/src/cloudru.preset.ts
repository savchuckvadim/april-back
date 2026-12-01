/**
 * Cloud.ru Evolution Foundation Models — модели в российском облаке Сбера за
 * OpenAI-совместимым API. Адрес и модель по умолчанию — одно место правды
 * для запасного поставщика разборов (`envEndpointOf` в @lib/llm-gateway),
 * модели «cloudru» контура резюме (`CloudRuProvider` в @lib/ai-rag) и
 * настройки «Модель Cloud.ru» в админке (@lib/vendor-settings).
 */

/** OpenAI-совместимый корень Cloud.ru: `/chat/completions`, `/embeddings`. */
export const CLOUDRU_DEFAULT_BASE_URL =
    'https://foundation-models.api.cloud.ru/v1';

/**
 * Модель по умолчанию — имя из примера вызова в консоли Cloud.ru (автор/модель).
 * Каталог меняется: прежнюю Qwen/Qwen3-235B-A22B-Instruct-2507 убрали, и
 * каждый вызов получал HTTP 503 с пустым телом (01.12.2026). Живое имя без
 * выкладки задаётся настройкой «Модель Cloud.ru» (CLOUDRU_MODEL).
 */
export const CLOUDRU_DEFAULT_MODEL = 'ai-sage/GigaChat3.5-432B-A28B';
