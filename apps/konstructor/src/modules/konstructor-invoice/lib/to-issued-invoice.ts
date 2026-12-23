import { KonstructorInvoice } from 'generated/prisma';
import { bigintConvertToNumber } from '@lib/shared';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    InvoiceRow,
    InvoiceSetKind,
    InvoiceSnapshot,
    InvoiceStatus,
    IssuedInvoice,
} from '../type/konstructor-invoice.type';
import { roundMoney } from './invoice-paid-status';

/**
 * Число из json строки счёта. Пишем его сами числом, но json читается как
 * `unknown`: строку разбираем, остальное (объект, null, мусор) даёт 0.
 */
const jsonNumber = (value: unknown): number => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : 0;
    }
    if (typeof value === 'string') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
};

/**
 * Строка счёта из json: читаем то, что сами записали, мусор отбрасываем.
 * Сумма — до копеек: строки до 23.12.2026 хранят её с хвостом плавающей
 * точки (64814.399999999994), переписывать их не нужно.
 */
const toRow = (value: unknown): InvoiceRow | null => {
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const raw = value as Record<string, unknown>;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) {
        return null;
    }
    return {
        name,
        quantity: jsonNumber(raw.quantity),
        sum: roundMoney(jsonNumber(raw.sum)),
    };
};

const toRows = (value: unknown): InvoiceRow[] =>
    Array.isArray(value)
        ? value.map(toRow).filter((row): row is InvoiceRow => row !== null)
        : [];

const KNOWN_STATUSES: readonly string[] = Object.values(INVOICE_STATUS);

const toStatus = (value: string): InvoiceStatus =>
    KNOWN_STATUSES.includes(value)
        ? (value as InvoiceStatus)
        : INVOICE_STATUS.issued;

/** Снимок из json: пишем его сами, читаем только объект версии 1. */
const toSnapshot = (value: unknown): InvoiceSnapshot | null =>
    typeof value === 'object' &&
    value !== null &&
    (value as { v?: unknown }).v === 1
        ? (value as InvoiceSnapshot)
        : null;

const toSetKind = (value: string): InvoiceSetKind =>
    value === INVOICE_SET_KIND.alternative
        ? INVOICE_SET_KIND.alternative
        : INVOICE_SET_KIND.general;

/**
 * Строка Prisma в доменный вид: `bigint` — через `bigintConvertToNumber`
 * (`@lib/shared`), `Decimal` — его собственным `toNumber()`, строковые
 * перечисления проверяются. Наружу модуля Prisma-типы не уходят.
 */
export const toIssuedInvoice = (row: KonstructorInvoice): IssuedInvoice => ({
    id: row.id,
    portalId: bigintConvertToNumber(row.portalId),
    domain: row.domain,
    dealId: row.dealId,
    variantSmartId: row.variantSmartId,
    userId: row.userId,
    managerUserId: row.managerUserId,
    providerRqId: bigintConvertToNumber(row.providerRqId),
    providerName: row.providerName,
    providerInn: row.providerInn,
    number: row.number,
    issuedAt: row.issuedAt,
    clientInn: row.clientInn,
    clientName: row.clientName,
    clientType: row.clientType,
    sum: row.sum.toNumber(),
    setKind: toSetKind(row.setKind),
    setIndex: row.setIndex,
    complectCode: row.complectCode,
    complectTitle: row.complectTitle,
    contractType: row.contractType,
    supplyTitle: row.supplyTitle,
    rows: toRows(row.rows),
    fileUrl: row.fileUrl,
    diskFileId: row.diskFileId ? bigintConvertToNumber(row.diskFileId) : null,
    status: toStatus(row.status),
    paidAt: row.paidAt,
    paidSum: row.paidSum ? row.paidSum.toNumber() : null,
    cancelledAt: row.cancelledAt,
    cancelledByUserId: row.cancelledByUserId,
    fingerprint: row.fingerprint,
    version: row.version,
    supersededAt: row.supersededAt,
    snapshot: toSnapshot(row.snapshot),
});
