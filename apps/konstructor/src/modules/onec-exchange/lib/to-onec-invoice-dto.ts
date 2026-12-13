import {
    InvoiceAllocation,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import type { OnecInvoiceMapping } from '@app/konstructor/modules/onec-catalog';
import {
    OnecInvoiceAllocationDto,
    OnecInvoiceDetailDto,
    OnecInvoiceDto,
} from '../dto/onec-invoice.dto';

const day = (value: Date): string => value.toISOString().slice(0, 10);

/** Версия счёта журнала для 1С и отладки: даты строками, без служебных полей. */
export const toOnecInvoiceDto = (invoice: IssuedInvoice): OnecInvoiceDto => ({
    id: invoice.id,
    number: invoice.number,
    version: invoice.version,
    superseded: Boolean(invoice.supersededAt),
    issuedAt: day(invoice.issuedAt),
    dealId: invoice.dealId,
    variantSmartId: invoice.variantSmartId,
    providerName: invoice.providerName,
    providerInn: invoice.providerInn,
    clientInn: invoice.clientInn,
    clientName: invoice.clientName,
    clientType: invoice.clientType,
    sum: invoice.sum,
    setKind: invoice.setKind,
    setIndex: invoice.setIndex,
    complectTitle: invoice.complectTitle,
    contractType: invoice.contractType,
    supplyTitle: invoice.supplyTitle,
    rows: invoice.rows.map(row => ({ ...row })),
    fileUrl: invoice.fileUrl,
    status: invoice.status,
    paidAt: invoice.paidAt ? day(invoice.paidAt) : null,
    paidSum: invoice.paidSum,
});

const toAllocationDto = (
    allocation: InvoiceAllocation,
): OnecInvoiceAllocationDto => ({
    operationId: allocation.operationId,
    paymentId: allocation.paymentId,
    sum: allocation.sum,
    paymentDate: allocation.paymentDate ? day(allocation.paymentDate) : null,
    active: !allocation.releasedAt,
});

/** Детализация версии: поля списка, снимок, доли платежей и GUID 1С. */
export const toOnecInvoiceDetailDto = (
    invoice: IssuedInvoice,
    allocations: readonly InvoiceAllocation[],
    onec: OnecInvoiceMapping,
): OnecInvoiceDetailDto => ({
    ...toOnecInvoiceDto(invoice),
    snapshot: invoice.snapshot
        ? (invoice.snapshot as unknown as Record<string, unknown>)
        : null,
    allocations: allocations.map(toAllocationDto),
    onec: {
        ...onec,
        blocks: onec.blocks.map(block => ({ ...block })),
        unmapped: [...onec.unmapped],
    },
});
