import { Injectable, NotFoundException } from '@nestjs/common';
import { PageSlice, PageWindow } from '@lib/shared';
import {
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    buildPaymentRefs,
    ManualAllocation,
    OnecPaymentFilter,
    OnecPaymentMatchService,
    OnecPaymentRecord,
    OnecPaymentService,
} from '@app/konstructor/modules/onec-exchange';
import { OnecCatalogService } from '@app/konstructor/modules/onec-catalog';
import {
    AdminInvoiceCandidateDto,
    AdminOnecBackfillResultDto,
    AdminOnecPaymentDto,
} from '../dto/admin-onec-payments.dto';

const day = (value: Date | null): string | null =>
    value ? value.toISOString().slice(0, 10) : null;

const toCandidate = (invoice: IssuedInvoice): AdminInvoiceCandidateDto => ({
    id: invoice.id,
    number: invoice.number,
    version: invoice.version,
    superseded: Boolean(invoice.supersededAt),
    dealId: invoice.dealId,
    sum: invoice.sum,
    paidSum: invoice.paidSum,
    status: invoice.status,
    complectTitle: invoice.complectTitle,
    supplyTitle: invoice.supplyTitle,
    clientInn: invoice.clientInn,
    issuedAt: invoice.issuedAt.toISOString().slice(0, 10),
});

/**
 * Оплаты из 1С в админке: список с телом платежа и кандидатами, ручная
 * привязка и отвязка, временный перенос старых оплат в доли.
 */
@Injectable()
export class AdminOnecPaymentsService {
    constructor(
        private readonly payments: OnecPaymentService,
        private readonly matcher: OnecPaymentMatchService,
        private readonly invoices: KonstructorInvoiceService,
        private readonly catalog: OnecCatalogService,
    ) {}

    async list(
        portalId: number,
        filter: OnecPaymentFilter,
        window: PageWindow,
    ): Promise<PageSlice<AdminOnecPaymentDto>> {
        const slice = await this.payments.listRecords(portalId, filter, window);
        const items: AdminOnecPaymentDto[] = [];
        for (const record of slice.items) {
            items.push(await this.toAdmin(record));
        }
        return { items, total: slice.total };
    }

    async resolve(
        portalId: number,
        operationId: string,
        allocations: readonly ManualAllocation[],
    ): Promise<AdminOnecPaymentDto> {
        await this.requireOwn(portalId, operationId);
        const domain = await this.catalog.portalDomain(portalId);
        const record = await this.matcher.resolveManually(
            operationId,
            allocations,
            domain,
        );
        return this.toAdmin(this.requireRecord(record, operationId));
    }

    async release(
        portalId: number,
        operationId: string,
    ): Promise<AdminOnecPaymentDto> {
        await this.requireOwn(portalId, operationId);
        const domain = await this.catalog.portalDomain(portalId);
        const record = await this.matcher.releaseManually(operationId, domain);
        return this.toAdmin(this.requireRecord(record, operationId));
    }

    async backfill(portalId: number): Promise<AdminOnecBackfillResultDto> {
        const fingerprints = await this.invoices.backfillFingerprints(portalId);
        const { allocated, skipped } =
            await this.payments.backfillAllocations(portalId);
        return { fingerprints, allocated, skipped };
    }

    private async toAdmin(
        record: OnecPaymentRecord,
    ): Promise<AdminOnecPaymentDto> {
        const refs = buildPaymentRefs(record);
        const found = new Map<string, IssuedInvoice>();
        for (const ref of refs) {
            for (const invoice of await this.invoices.findByNumber(
                record.portalId,
                ref.number,
            )) {
                found.set(invoice.id, invoice);
            }
        }
        if (!refs.length && record.inn) {
            for (const invoice of await this.invoices.findOpenByClientInn(
                record.portalId,
                record.inn,
            )) {
                found.set(invoice.id, invoice);
            }
        }
        return {
            ...(await this.payments.operationOf(record)),
            number: record.number,
            paymentDate: day(record.paymentDate),
            inn: record.inn,
            orgInn: record.orgInn,
            sum: record.sum,
            purpose: record.purpose,
            refs: refs.map(ref => ({ ...ref })),
            candidates: [...found.values()].map(toCandidate),
        };
    }

    private async requireOwn(portalId: number, operationId: string) {
        const record = await this.payments.findRecord(operationId);
        if (!record || record.portalId !== portalId) {
            throw new NotFoundException(
                `Операция ${operationId} не найдена на портале ${portalId}`,
            );
        }
        return record;
    }

    private requireRecord(
        record: OnecPaymentRecord | null,
        operationId: string,
    ): OnecPaymentRecord {
        if (!record) {
            throw new NotFoundException(`Операция ${operationId} не найдена`);
        }
        return record;
    }
}
