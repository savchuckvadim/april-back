import { Injectable, NotFoundException } from '@nestjs/common';
import { PageSlice, PageWindow } from '@lib/shared';
import {
    IssuedInvoice,
    KonstructorInvoiceService,
    normalizeInvoiceNumber,
} from '@app/konstructor/modules/konstructor-invoice';
import {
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
        return {
            items: await this.toAdminMany(portalId, slice.items),
            total: slice.total,
        };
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
        const [item] = await this.toAdminMany(record.portalId, [record]);
        return item;
    }

    /**
     * Платежи страницы с кандидатами: номера всех платежей сверяются с
     * журналом одним запросом, счета по найденным номерам и открытые счета
     * плательщиков без номера читаются по одному запросу на страницу. Счёт,
     * выставленный другому клиенту, тоже кандидат: оплата третьим лицом
     * привязывается руками.
     */
    private async toAdminMany(
        portalId: number,
        records: readonly OnecPaymentRecord[],
    ): Promise<AdminOnecPaymentDto[]> {
        const resolved = await this.matcher.resolveRefs(records);
        const numbersOf = resolved.map(({ refs, spellings }) =>
            refs.flatMap(
                ref =>
                    spellings.get(normalizeInvoiceNumber(ref.number)) ?? [
                        ref.number,
                    ],
            ),
        );
        const inns = records
            .filter((record, index) => !resolved[index].refs.length)
            .map(record => record.inn)
            .filter((inn): inn is string => Boolean(inn));
        const [byNumber, open] = await Promise.all([
            this.invoices.findByNumbers(portalId, numbersOf.flat()),
            this.invoices.findOpenByClientInns(portalId, inns),
        ]);

        const items: AdminOnecPaymentDto[] = [];
        for (const [index, record] of records.entries()) {
            const { refs } = resolved[index];
            const numbers = new Set(numbersOf[index]);
            const found = refs.length
                ? byNumber.filter(invoice => numbers.has(invoice.number))
                : open.filter(
                      invoice =>
                          Boolean(record.inn) &&
                          invoice.clientInn === record.inn,
                  );
            items.push({
                ...(await this.payments.operationOf(record)),
                number: record.number,
                paymentDate: day(record.paymentDate),
                inn: record.inn,
                orgInn: record.orgInn,
                sum: record.sum,
                purpose: record.purpose,
                refs: refs.map(ref => ({ ...ref })),
                candidates: [
                    ...new Map(
                        found.map(invoice => [invoice.id, invoice] as const),
                    ).values(),
                ].map(toCandidate),
            });
        }
        return items;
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
