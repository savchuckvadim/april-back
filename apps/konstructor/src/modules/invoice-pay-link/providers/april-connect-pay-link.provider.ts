import { Injectable } from '@nestjs/common';
import {
    AprilConnectError,
    AprilConnectInsecureBaseUrlError,
    AprilConnectAuthError,
    AprilConnectInvalidItemError,
    AprilConnectKeyNotConfiguredError,
    AprilConnectRequestError,
    AprilConnectValidationError,
    PayLinksClient,
    PAY_SITE_KEYS,
    type PaySiteKey,
} from '@lib/april-connect';
import {
    PAY_LINK_STATUS,
    PAY_LINK_PROVIDER,
    type PayLinkStatus,
} from '../type/invoice-pay-link.type';
import {
    InvoicePayLinkProvider,
    PayLinkProviderError,
    type InvoicePayLinkInput,
    type InvoicePayLinkResult,
} from './invoice-pay-link.provider';

const isSiteKey = (value: string): value is PaySiteKey =>
    (PAY_SITE_KEYS as readonly string[]).includes(value);

const toStatus = (status: string): PayLinkStatus =>
    status === PAY_LINK_STATUS.pending || status === PAY_LINK_STATUS.paid
        ? status
        : PAY_LINK_STATUS.unknown;

/**
 * Сервис ссылок на оплату: сервер оплат СБП (april-garant.ru) через
 * `PayLinksClient`. Повторы при сбоях сети, 5xx и 429 делает транспорт
 * клиента; сюда доходит окончательная ошибка, и она переводится в
 * `PayLinkProviderError`.
 */
@Injectable()
export class AprilConnectPayLinkProvider extends InvoicePayLinkProvider {
    readonly code = PAY_LINK_PROVIDER.aprilConnect;

    constructor(private readonly client: PayLinksClient) {
        super();
    }

    async create(input: InvoicePayLinkInput): Promise<InvoicePayLinkResult> {
        if (!isSiteKey(input.siteKey)) {
            throw new PayLinkProviderError(
                'rejected',
                `организация сервера оплат неизвестна: ${input.siteKey}`,
                'UnknownSiteKey',
            );
        }
        try {
            const link = await this.client.createPayLink({
                external_id: input.externalId,
                site_key: input.siteKey,
                invoice_number: input.invoiceNumber,
                amount: input.amount,
                customer_email: input.customerEmail,
                description: input.description,
                deal_id: String(input.dealId),
            });
            return {
                payUrl: link.pay_url,
                qrUrl: link.qr_url,
                status: toStatus(link.status),
                externalId: link.external_id,
            };
        } catch (error) {
            throw translate(error);
        }
    }
}

/** Ошибка клиента сервера оплат в нейтральную. Чужая ошибка (баг кода) уходит как есть. */
function translate(error: unknown): unknown {
    if (!(error instanceof AprilConnectError)) return error;
    const kind =
        error instanceof AprilConnectKeyNotConfiguredError ||
        error instanceof AprilConnectInsecureBaseUrlError ||
        // ключ отклонён сервером: чинится настройкой ключа, не повтором
        error instanceof AprilConnectAuthError
            ? 'not_configured'
            : error instanceof AprilConnectValidationError ||
                error instanceof AprilConnectInvalidItemError
              ? 'rejected'
              : 'unavailable';
    // в тексте ошибки HTTP бывает detail сервера (в нём может быть e-mail): в лог только код
    const message =
        error instanceof AprilConnectRequestError
            ? `HTTP ${error.httpStatus}`
            : error.message;
    return new PayLinkProviderError(kind, message, error.name);
}
