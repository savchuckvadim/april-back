import type { components } from './generated/pay-api.generated';
import type {
    PAY_LINK_STATUSES,
    PAY_SITE_KEYS,
} from './april-connect.constants';

/**
 * Типы контракта сервера оплат. Источник — сгенерированный
 * generated/pay-api.generated.ts (npm run april-connect:types): если сервер
 * поменяет поле, после перегенерации упадёт tsc у всех потребителей.
 */
type PaySchemas = components['schemas'];

/** Один счёт для создания платёжной ссылки. */
export type PayLinkRequestItem = PaySchemas['PayLinkBatchItemRequest'];

/** Платёжная ссылка в ответе сервера. */
export type PayLink = PaySchemas['PayLinkBatchItemResponse'];

export type PayLinkBatchRequest = PaySchemas['PayLinkBatchRequest'];
export type PayLinkBatchResponse = PaySchemas['PayLinkBatchResponse'];

/** Тело входящего вебхука payment.succeeded (Сервер 2 → мы). */
export type PaymentSucceededPayload =
    PaySchemas['PaymentSucceededWebhookPayload'];

/** Ошибки валидации сервера (FastAPI, HTTP 422). */
export type PayValidationErrorBody = PaySchemas['HTTPValidationError'];
export type PayValidationIssue = PaySchemas['ValidationError'];

export type PaySiteKey = PayLinkRequestItem['site_key'];
export type PayLinkStatus = PayLink['status'];

/**
 * Сверка рантайм-констант с контрактом: разойдутся — ошибка компиляции здесь,
 * а не в потребителе.
 */
type AssertSame<A, B> = [A] extends [B]
    ? [B] extends [A]
        ? true
        : never
    : never;
export const PAY_SITE_KEYS_MATCH_CONTRACT: AssertSame<
    (typeof PAY_SITE_KEYS)[number],
    PaySiteKey
> = true;
export const PAY_LINK_STATUSES_MATCH_CONTRACT: AssertSame<
    (typeof PAY_LINK_STATUSES)[number],
    PayLinkStatus
> = true;
