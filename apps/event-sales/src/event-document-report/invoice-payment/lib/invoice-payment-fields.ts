import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
} from '@lib/queue';
import { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { PBX_SALES_KONSTRUCTOR_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { INVOICE_PAYMENT_STATUS_TEXT } from '../constants/invoice-payment.const';

export type InvoicePaymentFields = Record<string, string>;

const PAID_DATE = PBX_SALES_KONSTRUCTOR_FIELD_CODES.op_invoice_paid_date;
const PAID_SUM = PBX_SALES_KONSTRUCTOR_FIELD_CODES.op_invoice_paid_sum;

/**
 * Полдень UTC дня оплаты: такой момент остаётся тем же днём в поясе любого
 * портала.
 */
const noonOf = (day: string): Date => new Date(`${day}T12:00:00Z`);

/**
 * Поля карточки (сделки или компании) по оплате: дата и сумма оплат сделки и
 * «ОП Текущий статус». Оплаченных счетов не осталось (отменили последний) —
 * дата и сумма очищаются. Поле, не установленное на портале, пропускается.
 */
export const buildInvoicePaymentFields = (
    event: SalesInvoicePaymentJobData,
    portal: PortalModel,
    entityType: 'deal' | 'company',
): InvoicePaymentFields => {
    const out: InvoicePaymentFields = {};
    const set = (code: string, value: string): void => {
        const field: IField | undefined = portal.getEntityFieldByCode(
            entityType,
            code,
        );
        if (field) {
            out[portal.getFieldBitrixId(field)] = value;
        }
    };

    const total = event.dealPaid;
    set(
        PAID_DATE,
        total ? new PBXDateTime(portal).crmDate(noonOf(total.date)) : '',
    );
    set(PAID_SUM, total ? String(total.sum) : '');
    set(
        PBX_SALES_EVENT_FIELD_CODES.op_current_status,
        event.status === SALES_INVOICE_PAYMENT_STATUS.paid
            ? INVOICE_PAYMENT_STATUS_TEXT.paid
            : INVOICE_PAYMENT_STATUS_TEXT.cancelled,
    );
    return out;
};

/** Коды полей оплаты, которых нет на портале у сделки или компании: для журнала. */
export const missingInvoicePaymentFields = (
    portal: PortalModel,
    entityType: 'deal' | 'company',
): string[] =>
    [PAID_DATE, PAID_SUM, PBX_SALES_EVENT_FIELD_CODES.op_current_status].filter(
        code => !portal.getEntityFieldByCode(entityType, code),
    );
