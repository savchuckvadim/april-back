import { Injectable } from '@nestjs/common';
import {
    INVOICE_STATUS,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import { checkPayLinkEligibility } from '../lib/pay-link-eligibility';
import { InvoicePayLinkRepository } from '../repositories/invoice-pay-link.repository';
import type {
    InvoicePayLink,
    InvoicePayLinkView,
} from '../type/invoice-pay-link.type';
import { InvoicePayLinkSettingsService } from './invoice-pay-link-settings.service';

/** Ссылка в ответе API. */
export const toPayLinkView = (
    link: InvoicePayLink,
    stale = false,
): InvoicePayLinkView => ({
    payUrl: link.payUrl,
    qrUrl: link.qrUrl,
    status: link.status,
    email: link.customerEmail,
    amount: link.amount,
    createdAt: link.createdAt.toISOString(),
    stale,
});

/** Ссылка устарела: счёт заменён новой версией или аннулирован. */
export const isPayLinkStale = (
    invoice: Pick<IssuedInvoice, 'supersededAt' | 'status'>,
): boolean =>
    invoice.supersededAt !== null ||
    invoice.status === INVOICE_STATUS.cancelled;

/** Ссылка счёта и признак, что менеджеру можно показать кнопку. */
export interface InvoicePayLinkState {
    readonly payLink: InvoicePayLinkView | null;
    readonly payLinkAvailable: boolean;
}

const NONE: InvoicePayLinkState = { payLink: null, payLinkAvailable: false };

/**
 * Состояние ссылок для списка счетов: настройка портала читается один раз,
 * ссылки всех счетов списка берутся одним запросом (без N+1). Сбой чтения
 * ссылок не ломает список: счета отдаются без ссылок.
 */
@Injectable()
export class InvoicePayLinkViewService {
    constructor(
        private readonly settings: InvoicePayLinkSettingsService,
        private readonly links: InvoicePayLinkRepository,
    ) {}

    /** Состояние по каждому счёту (ключ — id строки журнала). */
    async describe(
        domain: string,
        invoices: readonly IssuedInvoice[],
    ): Promise<Map<string, InvoicePayLinkState>> {
        const result = new Map<string, InvoicePayLinkState>();
        for (const invoice of invoices) result.set(invoice.id, NONE);
        if (invoices.length === 0) return result;

        // выданные ссылки видны и после выключения настройки: они продолжают
        // принимать оплату; новая выдача — только при включённой настройке
        const settings = await this.settings.read(domain);

        const links = await this.links
            .findByInvoices(invoices.map(invoice => invoice.id))
            .catch(() => new Map<string, InvoicePayLink>());
        for (const invoice of invoices) {
            const link = links.get(invoice.id);
            result.set(invoice.id, {
                payLink: link
                    ? toPayLinkView(link, isPayLinkStale(invoice))
                    : null,
                payLinkAvailable:
                    settings.enabled &&
                    checkPayLinkEligibility(invoice, settings.siteKeyOverrides)
                        .ok,
            });
        }
        return result;
    }
}
