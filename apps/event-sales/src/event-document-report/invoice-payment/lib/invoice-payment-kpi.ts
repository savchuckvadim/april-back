import { SalesInvoicePaymentJobData } from '@lib/queue';
import { PBX_SALES_KPI_LIST_FIELD_ITEM_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import { KpiEventPayload } from '../../../shared/kpi-list-flow/type/kpi-event-payload.type';
import { INVOICE_PAYMENT_KPI_TITLE } from '../constants/invoice-payment.const';
import { buildInvoicePaymentComment } from './invoice-payment-texts';

const ITEM = PBX_SALES_KPI_LIST_FIELD_ITEM_CODES;

/** Кто и где: ответственный сделки и привязки строки списка. */
export interface InvoicePaymentKpiOwner {
    readonly responsibleId: number;
    readonly companyId: number | null;
    /** Дата записи в формате CRM-поля портала. */
    readonly crmDateTime: string;
}

/**
 * Строка «ОП KPI» и «ОП История» «Счет оплачен»: тип «Счет», действие
 * «Оплачен». Код элемента — по счёту, поэтому повтор события второй строки не
 * создаёт. KPI-отчёт считает «Счет отправлен» по действию «Отправлен», строка
 * об оплате в этот счётчик не попадает.
 */
export const buildInvoicePaymentKpi = (
    event: SalesInvoicePaymentJobData,
    owner: InvoicePaymentKpiOwner,
): KpiEventPayload => {
    const links = [
        ...(owner.companyId ? [`CO_${owner.companyId}`] : []),
        `D_${event.dealId}`,
    ];
    return {
        name: INVOICE_PAYMENT_KPI_TITLE,
        values: {
            event_date: owner.crmDateTime,
            event_title: INVOICE_PAYMENT_KPI_TITLE,
            author: owner.responsibleId,
            responsible: owner.responsibleId,
            su: owner.responsibleId,
            crm: Object.fromEntries(
                links.map((link, index) => [`n${index}`, link]),
            ),
            ...(owner.companyId
                ? { crm_company: { n0: `CO_${owner.companyId}` } }
                : {}),
            manager_comment: buildInvoicePaymentComment(event),
        },
        items: {
            event_type: ITEM.event_type.ev_invoice,
            event_action: ITEM.event_action.act_pay,
            op_work_status: ITEM.op_work_status.op_status_in_work,
            op_result_status: ITEM.op_result_status.op_call_result_yes,
        },
        dedup: {
            key: `invoice_paid_${event.invoiceId}`,
            scope: 'both',
            mode: 'insert-once',
            requireEventTypeItem: true,
        },
    };
};
