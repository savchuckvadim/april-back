import type { PaySiteKey } from '@lib/april-connect';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import {
    INVOICE_STATUS,
    roundMoney,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import { PAY_LINK_ERROR_CODES, type PayLinkErrorCode } from './pay-link.const';
import { resolveSiteKey } from './pay-site-keys';

/** Итог проверки счёта: можно выдать ссылку или причина отказа. */
export type PayLinkEligibility =
    | {
          readonly ok: true;
          readonly siteKey: PaySiteKey;
          readonly amount: number;
      }
    | { readonly ok: false; readonly code: PayLinkErrorCode };

/**
 * Сумма к оплате: у выданного счёта вся сумма, у частично оплаченного
 * остаток (сумма минус сумма оплат 1С). Округляется до копеек.
 */
export const payableAmount = (
    invoice: Pick<IssuedInvoice, 'status' | 'sum' | 'paidSum'>,
): number =>
    invoice.status === INVOICE_STATUS.partial
        ? roundMoney(invoice.sum - (invoice.paidSum ?? 0))
        : roundMoney(invoice.sum);

/**
 * Подходит ли счёт под ссылку на оплату: физлицо (тип `fiz`; адвокатское
 * образование и ИП не включены), статус «выдан» или «частично оплачен»,
 * версия актуальная, поставщик есть в карте организаций сервера оплат и
 * остаток больше нуля. Первое нарушение в порядке проверки и есть причина.
 * Настройка портала и принадлежность счёта порталу проверяются снаружи.
 */
export function checkPayLinkEligibility(
    invoice: IssuedInvoice,
    siteKeyOverrides: Readonly<Record<string, PaySiteKey>> = {},
): PayLinkEligibility {
    const fail = (code: PayLinkErrorCode): PayLinkEligibility => ({
        ok: false,
        code,
    });
    if (invoice.clientType !== ClientTypeEnum.FIZ) {
        return fail(PAY_LINK_ERROR_CODES.notIndividual);
    }
    if (
        invoice.status !== INVOICE_STATUS.issued &&
        invoice.status !== INVOICE_STATUS.partial
    ) {
        return fail(PAY_LINK_ERROR_CODES.statusNotAllowed);
    }
    if (invoice.supersededAt !== null) {
        return fail(PAY_LINK_ERROR_CODES.superseded);
    }
    const siteKey = resolveSiteKey(invoice.providerInn, siteKeyOverrides);
    if (!siteKey) return fail(PAY_LINK_ERROR_CODES.providerUnknown);
    const amount = payableAmount(invoice);
    if (!(amount > 0)) return fail(PAY_LINK_ERROR_CODES.nothingToPay);
    return { ok: true, siteKey, amount };
}

/** «Оплата по счёту № 112-551 от 21.12.2026»: дата выдачи, день (UTC, колонка date). */
export const describePayment = (
    invoice: Pick<IssuedInvoice, 'number' | 'issuedAt'>,
): string => {
    const d = invoice.issuedAt;
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `Оплата по счёту № ${invoice.number} от ${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
};
