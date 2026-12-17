import type { components } from './generated/pay-api.generated';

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

/**
 * Тело входящего вебхука payment.succeeded (Сервер 2 → мы).
 *
 * Расхождение сгенерированного типа со схемой: в openapi/pay.openapi.json поле
 * event не входит в required (по умолчанию payment.succeeded), а генератор
 * сделал его обязательным. Здесь поле необязательное, как в схеме; читать
 * его как «отсутствует = payment.succeeded».
 */
export type PaymentSucceededPayload = Omit<
    PaySchemas['PaymentSucceededWebhookPayload'],
    'event'
> & { event?: PaySchemas['PaymentSucceededWebhookPayload']['event'] };

/** Ошибки валидации сервера (FastAPI, HTTP 422). */
export type PayValidationIssue = PaySchemas['ValidationError'];

export type PaySiteKey = PayLinkRequestItem['site_key'];
export type PayLinkStatus = PayLink['status'];
