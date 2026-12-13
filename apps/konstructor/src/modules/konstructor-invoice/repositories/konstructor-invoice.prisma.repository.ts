import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core';
import {
    bigintConvertToNumber,
    convertToBigint,
    PageSlice,
    PageWindow,
} from '@lib/shared';
import { OnecPaymentAllocation, Prisma } from 'generated/prisma';
import {
    AllocationRelease,
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    InvoiceAllocation,
    InvoiceAllocationInput,
    InvoiceFilter,
    InvoicePaymentChange,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
    JOURNAL_WRITE_OUTCOME,
    JournalWriteResult,
} from '../type/konstructor-invoice.type';
import { toIssuedInvoice } from '../lib/to-issued-invoice';
import { fingerprintInvoice } from '../lib/invoice-fingerprint';
import {
    resolveInvoicePaidStatus,
    roundMoney,
} from '../lib/invoice-paid-status';
import { KonstructorInvoiceRepository } from './konstructor-invoice.repository';

/** Строки счёта в колонку json: пустой список кладём как null. */
const toRowsJson = (
    input: IssuedInvoiceInput,
): Prisma.InputJsonValue | undefined =>
    input.rows?.length
        ? (input.rows as unknown as Prisma.InputJsonValue)
        : undefined;

const toSnapshotJson = (
    input: IssuedInvoiceInput,
): Prisma.InputJsonValue | undefined =>
    input.snapshot
        ? (input.snapshot as unknown as Prisma.InputJsonValue)
        : undefined;

/** Поля состава: одинаковы у новой версии и у повтора того же состава. */
const toWritableFields = (input: IssuedInvoiceInput) => ({
    domain: input.domain,
    dealId: input.dealId,
    variantSmartId: input.variantSmartId ?? null,
    userId: input.userId ?? null,
    providerName: input.providerName ?? null,
    providerInn: input.providerInn ?? null,
    issuedAt: input.issuedAt,
    clientInn: input.clientInn ?? null,
    clientName: input.clientName ?? null,
    clientType: input.clientType ?? null,
    // Decimal-колонка: Prisma принимает обычное число
    sum: input.sum,
    setKind: input.setKind ?? INVOICE_SET_KIND.general,
    setIndex: input.setIndex ?? null,
    complectCode: input.complectCode ?? null,
    complectTitle: input.complectTitle ?? null,
    contractType: input.contractType ?? null,
    supplyTitle: input.supplyTitle ?? null,
    rows: toRowsJson(input),
    snapshot: toSnapshotJson(input),
    fileUrl: input.fileUrl ?? null,
});

/**
 * Повтор того же состава: свежие файл, менеджер, вариант и снимок. Дата
 * выдачи остаётся первой: под ней счёт ушёл клиенту.
 */
const toTouchFields = (input: IssuedInvoiceInput, now: Date) => ({
    updatedAt: now,
    domain: input.domain,
    dealId: input.dealId,
    variantSmartId: input.variantSmartId ?? null,
    userId: input.userId ?? null,
    clientName: input.clientName ?? null,
    snapshot: toSnapshotJson(input),
    fileUrl: input.fileUrl ?? null,
});

const isUniqueViolation = (error: unknown): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002';

const toAllocation = (row: OnecPaymentAllocation): InvoiceAllocation => ({
    id: row.id,
    portalId: bigintConvertToNumber(row.portalId),
    operationId: row.operationId,
    paymentId: row.paymentId,
    invoiceId: row.invoiceId,
    sum: row.sum.toNumber(),
    paymentDate: row.paymentDate,
    createdAt: row.createdAt,
    releasedAt: row.releasedAt,
});

/** Дата оплаты счёта — последняя из активных долей. */
const latestPaymentDate = (
    rows: readonly OnecPaymentAllocation[],
): Date | null =>
    rows.reduce<Date | null>((latest, row) => {
        const date = row.paymentDate ?? row.createdAt;
        return date && (!latest || date > latest) ? date : latest;
    }, null);

const sumOf = (rows: readonly { sum: Prisma.Decimal }[]): number =>
    roundMoney(rows.reduce((acc, row) => acc + row.sum.toNumber(), 0));

@Injectable()
export class KonstructorInvoicePrismaRepository
    implements KonstructorInvoiceRepository
{
    constructor(private readonly prisma: PrismaService) {}

    async saveIssued(
        input: IssuedInvoiceInput & { readonly fingerprint: string },
    ): Promise<JournalWriteResult> {
        const now = new Date();
        const providerRqId = convertToBigint(input.providerRqId);
        const siblings = await this.findByRqNumber(
            input.providerRqId,
            input.number,
        );

        // тот же состав: по сохранённому отпечатку или посчитанному у старой строки
        const same = siblings.find(
            invoice =>
                (invoice.fingerprint ?? fingerprintInvoice(invoice)) ===
                input.fingerprint,
        );
        if (same) {
            const row = await this.prisma.konstructorInvoice.update({
                where: { id: same.id },
                data: {
                    ...toTouchFields(input, now),
                    fingerprint: input.fingerprint,
                },
            });
            return {
                invoice: toIssuedInvoice(row),
                outcome: JOURNAL_WRITE_OUTCOME.same,
                previous: siblings.filter(invoice => invoice.id !== same.id),
            };
        }

        const version =
            siblings.reduce(
                (max, invoice) => Math.max(max, invoice.version),
                0,
            ) + 1;
        try {
            const row = await this.prisma.$transaction(async tx => {
                const created = await tx.konstructorInvoice.create({
                    data: {
                        id: randomUUID(),
                        createdAt: now,
                        updatedAt: now,
                        portalId: convertToBigint(input.portalId),
                        providerRqId,
                        number: input.number,
                        fingerprint: input.fingerprint,
                        version,
                        status: INVOICE_STATUS.issued,
                        ...toWritableFields(input),
                    },
                });
                if (siblings.length) {
                    await tx.konstructorInvoice.updateMany({
                        where: {
                            providerRqId,
                            number: input.number,
                            supersededAt: null,
                            id: { not: created.id },
                        },
                        data: { supersededAt: now, updatedAt: now },
                    });
                }
                return created;
            });
            return {
                invoice: toIssuedInvoice(row),
                outcome: siblings.length
                    ? JOURNAL_WRITE_OUTCOME.version
                    : JOURNAL_WRITE_OUTCOME.created,
                previous: siblings,
            };
        } catch (error) {
            // тот же состав записала параллельная генерация
            if (!isUniqueViolation(error)) {
                throw error;
            }
            const raced = await this.prisma.konstructorInvoice.findUnique({
                where: {
                    providerRqId_number_fingerprint: {
                        providerRqId,
                        number: input.number,
                        fingerprint: input.fingerprint,
                    },
                },
            });
            if (!raced) {
                throw error;
            }
            return {
                invoice: toIssuedInvoice(raced),
                outcome: JOURNAL_WRITE_OUTCOME.same,
                previous: siblings,
            };
        }
    }

    async findById(id: string): Promise<IssuedInvoice | null> {
        const row = await this.prisma.konstructorInvoice.findUnique({
            where: { id },
        });
        return row ? toIssuedInvoice(row) : null;
    }

    async findByRqNumber(
        providerRqId: number,
        number: string,
    ): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: { providerRqId: convertToBigint(providerRqId), number },
            orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
        });
        return rows.map(toIssuedInvoice);
    }

    async findPortalId(domain: string): Promise<number | null> {
        const portal = await this.prisma.portal.findFirst({
            where: { domain },
            select: { id: true },
        });
        return portal ? bigintConvertToNumber(portal.id) : null;
    }

    async findByNumber(
        portalId: number,
        number: string,
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: {
                portalId: convertToBigint(portalId),
                number,
                ...(providerInn ? { providerInn } : {}),
            },
            orderBy: [{ version: 'desc' }, { issuedAt: 'desc' }],
        });
        return rows.map(toIssuedInvoice);
    }

    async findOpenByClientInn(
        portalId: number,
        clientInn: string,
    ): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: {
                portalId: convertToBigint(portalId),
                clientInn,
                status: { in: [INVOICE_STATUS.issued, INVOICE_STATUS.partial] },
            },
            orderBy: { issuedAt: 'desc' },
        });
        return rows.map(toIssuedInvoice);
    }

    private buildWhere(
        portalId: number,
        filter: InvoiceFilter,
    ): Prisma.KonstructorInvoiceWhereInput {
        const issuedAt = {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lte: filter.to } : {}),
        };
        return {
            portalId: convertToBigint(portalId),
            ...(Object.keys(issuedAt).length ? { issuedAt } : {}),
            ...(filter.dealId ? { dealId: filter.dealId } : {}),
            ...(filter.clientInn ? { clientInn: filter.clientInn } : {}),
            ...(filter.clientType ? { clientType: filter.clientType } : {}),
            ...(filter.number ? { number: filter.number } : {}),
            ...(filter.status ? { status: filter.status } : {}),
        };
    }

    async list(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<IssuedInvoice>> {
        const where = this.buildWhere(portalId, filter);
        const [rows, total] = await Promise.all([
            this.prisma.konstructorInvoice.findMany({
                where,
                orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }],
                skip: window.skip,
                take: window.take,
            }),
            this.prisma.konstructorInvoice.count({ where }),
        ]);
        return { items: rows.map(toIssuedInvoice), total };
    }

    async listByDeal(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<IssuedInvoice[]>> {
        const where = this.buildWhere(portalId, filter);
        const [page, all] = await Promise.all([
            this.prisma.konstructorInvoice.groupBy({
                by: ['dealId'],
                where,
                _max: { createdAt: true },
                orderBy: { _max: { createdAt: 'desc' } },
                skip: window.skip,
                take: window.take,
            }),
            this.prisma.konstructorInvoice.groupBy({ by: ['dealId'], where }),
        ]);
        const dealIds = page.map(group => group.dealId);
        if (!dealIds.length) {
            return { items: [], total: all.length };
        }
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: { ...where, dealId: { in: dealIds } },
            orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }],
        });
        const items = dealIds.map(dealId =>
            rows.filter(row => row.dealId === dealId).map(toIssuedInvoice),
        );
        return { items, total: all.length };
    }

    async findPaidByDeal(
        portalId: number,
        dealId: number,
    ): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: {
                portalId: convertToBigint(portalId),
                dealId,
                status: { in: [INVOICE_STATUS.paid, INVOICE_STATUS.partial] },
            },
            orderBy: { paidAt: 'desc' },
        });
        return rows.map(toIssuedInvoice);
    }

    async reallocate(
        release: AllocationRelease | null,
        allocate: readonly InvoiceAllocationInput[],
    ): Promise<InvoicePaymentChange[]> {
        const releaseWhere: Prisma.OnecPaymentAllocationWhereInput | null =
            release && (release.paymentId || release.operationId)
                ? {
                      releasedAt: null,
                      ...(release.paymentId
                          ? { paymentId: release.paymentId }
                          : {}),
                      ...(release.operationId
                          ? { operationId: release.operationId }
                          : {}),
                  }
                : null;

        return this.prisma.$transaction(async tx => {
            const now = new Date();
            const released = releaseWhere
                ? await tx.onecPaymentAllocation.findMany({
                      where: releaseWhere,
                  })
                : [];
            const touched = [
                ...new Set([
                    ...released.map(row => row.invoiceId),
                    ...allocate.map(entry => entry.invoiceId),
                ]),
            ];
            if (!touched.length) {
                return [];
            }
            const before = await tx.konstructorInvoice.findMany({
                where: { id: { in: touched } },
            });

            if (released.length) {
                await tx.onecPaymentAllocation.updateMany({
                    where: { id: { in: released.map(row => row.id) } },
                    data: { releasedAt: now, updatedAt: now },
                });
            }
            if (allocate.length) {
                await tx.onecPaymentAllocation.createMany({
                    data: allocate.map(entry => ({
                        id: randomUUID(),
                        createdAt: now,
                        updatedAt: now,
                        portalId: convertToBigint(entry.portalId),
                        operationId: entry.operationId,
                        paymentId: entry.paymentId,
                        invoiceId: entry.invoiceId,
                        sum: roundMoney(entry.sum),
                        paymentDate: entry.paymentDate,
                    })),
                });
            }

            const changes: InvoicePaymentChange[] = [];
            for (const row of before) {
                const active = await tx.onecPaymentAllocation.findMany({
                    where: { invoiceId: row.id, releasedAt: null },
                });
                const paidSum = sumOf(active);
                const current = toIssuedInvoice(row);
                const after = await tx.konstructorInvoice.update({
                    where: { id: row.id },
                    data: {
                        status: resolveInvoicePaidStatus(
                            current.status,
                            current.sum,
                            paidSum,
                        ),
                        paidSum: paidSum > 0 ? paidSum : null,
                        paidAt: paidSum > 0 ? latestPaymentDate(active) : null,
                        updatedAt: now,
                    },
                });
                changes.push({
                    before: current,
                    after: toIssuedInvoice(after),
                    allocated: roundMoney(
                        allocate
                            .filter(entry => entry.invoiceId === row.id)
                            .reduce((acc, entry) => acc + entry.sum, 0),
                    ),
                    released: sumOf(
                        released.filter(entry => entry.invoiceId === row.id),
                    ),
                });
            }
            return changes;
        });
    }

    async findAllocations(invoiceId: string): Promise<InvoiceAllocation[]> {
        const rows = await this.prisma.onecPaymentAllocation.findMany({
            where: { invoiceId },
            orderBy: { createdAt: 'desc' },
        });
        return rows.map(toAllocation);
    }

    async findActiveAllocationsByPayment(
        portalId: number,
        paymentId: string,
    ): Promise<InvoiceAllocation[]> {
        const rows = await this.prisma.onecPaymentAllocation.findMany({
            where: {
                portalId: convertToBigint(portalId),
                paymentId,
                releasedAt: null,
            },
            orderBy: { createdAt: 'asc' },
        });
        return rows.map(toAllocation);
    }

    async findActiveAllocationsByOperation(
        operationId: string,
    ): Promise<InvoiceAllocation[]> {
        const rows = await this.prisma.onecPaymentAllocation.findMany({
            where: { operationId, releasedAt: null },
            orderBy: { createdAt: 'asc' },
        });
        return rows.map(toAllocation);
    }

    async markCancelled(id: string): Promise<IssuedInvoice | null> {
        return this.updateStatus(id, {
            status: INVOICE_STATUS.cancelled,
            paidAt: null,
            paidSum: null,
        });
    }

    async setFingerprint(id: string, fingerprint: string): Promise<void> {
        await this.prisma.konstructorInvoice.update({
            where: { id },
            data: { fingerprint },
        });
    }

    async findWithoutFingerprint(portalId: number): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: { portalId: convertToBigint(portalId), fingerprint: null },
        });
        return rows.map(toIssuedInvoice);
    }

    async deleteStale(
        portalId: number,
        status: InvoiceStatus,
        olderThan: Date,
    ): Promise<number> {
        const result = await this.prisma.konstructorInvoice.deleteMany({
            where: {
                portalId: convertToBigint(portalId),
                status,
                issuedAt: { lt: olderThan },
            },
        });
        return result.count;
    }

    /** Строки уже нет (чистка журнала прошла раньше оплаты) — null без исключения. */
    private async updateStatus(
        id: string,
        data: Prisma.KonstructorInvoiceUpdateInput,
    ): Promise<IssuedInvoice | null> {
        const updated = await this.prisma.konstructorInvoice.updateMany({
            where: { id },
            data: { ...data, updatedAt: new Date() },
        });
        if (!updated.count) {
            return null;
        }
        return this.findById(id);
    }
}
