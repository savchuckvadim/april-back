import 'reflect-metadata';
import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
} from '@lib/queue';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    buildInvoicePaymentFields,
    missingInvoicePaymentFields,
} from '../lib/invoice-payment-fields';
import { buildInvoicePaymentKpi } from '../lib/invoice-payment-kpi';
import { resolvePaymentStageMove } from '../lib/invoice-payment-stage';
import {
    buildInvoicePaymentComment,
    buildInvoicePaymentMessage,
} from '../lib/invoice-payment-texts';

const event = (
    patch: Partial<SalesInvoicePaymentJobData> = {},
): SalesInvoicePaymentJobData => ({
    eventId: 'op-1:inv-1',
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    status: SALES_INVOICE_PAYMENT_STATUS.paid,
    invoiceId: 'inv-1',
    invoiceNumber: '112-551',
    invoiceDescription: '№ 112-551: ГАРАНТ-Офис, 45 000 ₽',
    paymentDate: '2026-12-05',
    paymentSum: 45000,
    dealPaid: { sum: 45000, date: '2026-12-05' },
    ...patch,
});

/** Портал, на котором установлены перечисленные поля сделки. */
const portalWith = (codes: string[]): PortalModel =>
    ({
        getEntityFieldByCode: (_entity: string, code: string) =>
            codes.includes(code) ? { code, bitrixId: code } : undefined,
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId.toUpperCase()}`,
        getTimezone: () => 'Europe/Moscow',
    }) as unknown as PortalModel;

const ALL = [
    'op_invoice_paid_date',
    'op_invoice_paid_sum',
    'op_current_status',
];

describe('поля оплаты в карточке', () => {
    it('дата, сумма и «ОП Текущий статус»', () => {
        expect(
            buildInvoicePaymentFields(event(), portalWith(ALL), 'deal'),
        ).toEqual({
            UF_CRM_OP_INVOICE_PAID_DATE: '05.12.2026',
            UF_CRM_OP_INVOICE_PAID_SUM: '45000',
            UF_CRM_OP_CURRENT_STATUS: 'Счет оплачен',
        });
    });

    it('отмена последней оплаты очищает дату и сумму', () => {
        expect(
            buildInvoicePaymentFields(
                event({
                    status: SALES_INVOICE_PAYMENT_STATUS.cancelled,
                    dealPaid: null,
                }),
                portalWith(ALL),
                'deal',
            ),
        ).toEqual({
            UF_CRM_OP_INVOICE_PAID_DATE: '',
            UF_CRM_OP_INVOICE_PAID_SUM: '',
            UF_CRM_OP_CURRENT_STATUS: 'Оплата счета отменена',
        });
    });

    it('неустановленные поля пропускаются', () => {
        expect(
            buildInvoicePaymentFields(event(), portalWith([]), 'company'),
        ).toEqual({});
    });

    it('компания получает только «ОП Текущий статус», даже если поля даты и суммы у неё есть', () => {
        expect(
            buildInvoicePaymentFields(event(), portalWith(ALL), 'company'),
        ).toEqual({ UF_CRM_OP_CURRENT_STATUS: 'Счет оплачен' });
    });
});

describe('журнал: каких полей оплаты нет на портале', () => {
    it('у сделки ждём дату, сумму и статус', () => {
        expect(missingInvoicePaymentFields(portalWith([]), 'deal')).toEqual(
            ALL,
        );
    });

    it('у компании ждём только статус', () => {
        expect(missingInvoicePaymentFields(portalWith([]), 'company')).toEqual([
            'op_current_status',
        ]);
        expect(
            missingInvoicePaymentFields(
                portalWith(['op_current_status']),
                'company',
            ),
        ).toEqual([]);
    });
});

describe('стадия «Оплачен»', () => {
    it('двигает только вперёд', () => {
        expect(resolvePaymentStageMove('sales_money_await')).toBe('sales_paid');
        expect(resolvePaymentStageMove('sales_offer_create')).toBe(
            'sales_paid',
        );
        expect(resolvePaymentStageMove('sales_paid')).toBeNull();
        expect(resolvePaymentStageMove('sales_supply')).toBeNull();
        expect(resolvePaymentStageMove('sales_success')).toBeNull();
        expect(resolvePaymentStageMove('sales_fail')).toBeNull();
        expect(resolvePaymentStageMove(null)).toBeNull();
    });
});

describe('строка «Счет оплачен»', () => {
    const owner = {
        responsibleId: 7,
        companyId: 42,
        crmDateTime: '05.12.2026 12:00:00',
    };

    it('тип «Счет», действие «Оплачен», код по счёту — повтора нет', () => {
        const payload = buildInvoicePaymentKpi(event(), owner);

        expect(payload.items).toMatchObject({
            event_type: 'ev_invoice',
            event_action: 'act_pay',
        });
        expect(payload.dedup).toEqual({
            key: 'invoice_paid_inv-1',
            scope: 'both',
            mode: 'insert-once',
            requireEventTypeItem: true,
        });
        expect(payload.values.crm).toEqual({ n0: 'CO_42', n1: 'D_220625' });
    });

    it('сделка без компании: привязка только к сделке', () => {
        const payload = buildInvoicePaymentKpi(event(), {
            ...owner,
            companyId: null,
        });

        expect(payload.values.crm).toEqual({ n0: 'D_220625' });
        expect(payload.values.crm_company).toBeUndefined();
    });
});

describe('тексты', () => {
    it('комментарий об оплате и отмене', () => {
        expect(buildInvoicePaymentComment(event())).toContain(
            'Оплачен счёт № 112-551',
        );
        expect(
            buildInvoicePaymentComment(
                event({ status: SALES_INVOICE_PAYMENT_STATUS.cancelled }),
            ),
        ).toContain('Оплата по счёту № 112-551 снята в 1С');
    });

    it('сообщение менеджеру ведёт на сделку', () => {
        expect(buildInvoicePaymentMessage(event())).toContain(
            'https://gsr.bitrix24.ru/crm/deal/details/220625/',
        );
    });
});
