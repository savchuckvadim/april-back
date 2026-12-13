import { SalesInvoicePaymentJobData } from '@lib/queue';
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
 * Какие поля оплаты пишутся в карточку. Дата и сумма оплаты живут только в
 * сделке (решение владельца 13.12, так же в шаблоне полей); компания получает
 * один «ОП Текущий статус».
 */
const invoicePaymentFieldCodes = (entityType: 'deal' | 'company'): string[] =>
    entityType === 'deal'
        ? [PAID_DATE, PAID_SUM, PBX_SALES_EVENT_FIELD_CODES.op_current_status]
        : [PBX_SALES_EVENT_FIELD_CODES.op_current_status];

/**
 * Поля карточки по оплате. Сделка: дата и сумма оплат сделки и «ОП Текущий
 * статус»; оплаченных счетов не осталось (отменили последний) — дата и сумма
 * очищаются. Компания: только «ОП Текущий статус». Поле, не установленное на
 * портале, пропускается.
 */
export const buildInvoicePaymentFields = (
    event: SalesInvoicePaymentJobData,
    portal: PortalModel,
    entityType: 'deal' | 'company',
): InvoicePaymentFields => {
    const out: InvoicePaymentFields = {};
    const codes = invoicePaymentFieldCodes(entityType);
    const set = (code: string, value: string): void => {
        if (!codes.includes(code)) return;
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
        INVOICE_PAYMENT_STATUS_TEXT[event.status] ??
            INVOICE_PAYMENT_STATUS_TEXT.cancelled,
    );
    return out;
};

/** Коды полей оплаты, которых нет на портале у сделки или компании: для журнала. */
export const missingInvoicePaymentFields = (
    portal: PortalModel,
    entityType: 'deal' | 'company',
): string[] =>
    invoicePaymentFieldCodes(entityType).filter(
        code => !portal.getEntityFieldByCode(entityType, code),
    );
