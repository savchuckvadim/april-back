import { OnecPayment } from 'generated/prisma';
import { bigintConvertToNumber } from '@lib/shared';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecMatchType,
    OnecPaymentInvoiceRef,
    OnecPaymentRecord,
    OnecPaymentState,
    OnecPaymentStatus,
} from '../type/onec-payment.type';

const STATES = Object.values(ONEC_PAYMENT_STATE) as string[];
const MATCH_TYPES = Object.values(ONEC_MATCH_TYPE) as string[];

const toStatus = (value: string): OnecPaymentStatus =>
    value === ONEC_PAYMENT_STATUS.cancelled
        ? ONEC_PAYMENT_STATUS.cancelled
        : ONEC_PAYMENT_STATUS.paid;

const toState = (value: string): OnecPaymentState =>
    STATES.includes(value)
        ? (value as OnecPaymentState)
        : ONEC_PAYMENT_STATE.queued;

const toMatchType = (value: string | null): OnecMatchType | null =>
    value && MATCH_TYPES.includes(value) ? (value as OnecMatchType) : null;

const textOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

const numberOrNull = (value: unknown): number | null => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};

/** Счета из тела запроса 1С, сохранённого в `raw`. */
const toInvoiceRefs = (raw: unknown): OnecPaymentInvoiceRef[] => {
    if (typeof raw !== 'object' || raw === null) {
        return [];
    }
    const invoices = (raw as Record<string, unknown>).invoices;
    if (!Array.isArray(invoices)) {
        return [];
    }
    return invoices
        .filter(
            (item): item is Record<string, unknown> =>
                typeof item === 'object' && item !== null,
        )
        .map(item => ({
            onecId: textOrNull(item.onecId),
            externalInvoiceId: textOrNull(item.externalInvoiceId),
            number: textOrNull(item.number),
            date: textOrNull(item.date),
            sum: numberOrNull(item.sum),
        }));
};

/** Строка Prisma в доменный вид: bigint и Decimal — в числа. */
export const toOnecPaymentRecord = (row: OnecPayment): OnecPaymentRecord => ({
    id: row.id,
    portalId: bigintConvertToNumber(row.portalId),
    paymentId: row.paymentId,
    status: toStatus(row.status),
    number: row.number,
    paymentDate: row.paymentDate,
    inn: row.inn,
    orgInn: row.orgInn,
    sum: row.sum.toNumber(),
    purpose: row.purpose,
    invoiceId: row.invoiceId,
    state: toState(row.state),
    matchType: toMatchType(row.matchType),
    invoices: toInvoiceRefs(row.raw),
    error: row.error,
    receivedAt: row.createdAt,
    processedAt: row.processedAt,
});
