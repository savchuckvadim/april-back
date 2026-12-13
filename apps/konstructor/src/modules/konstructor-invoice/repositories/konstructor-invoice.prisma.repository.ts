import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core';
import {
    bigintConvertToNumber,
    convertToBigint,
    PageSlice,
    PageWindow,
} from '@lib/shared';
import { Prisma } from 'generated/prisma';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    InvoiceFilter,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
} from '../type/konstructor-invoice.type';
import { toIssuedInvoice } from '../lib/to-issued-invoice';
import { KonstructorInvoiceRepository } from './konstructor-invoice.repository';

/** Строки счёта в колонку json: пустой список кладём как null. */
const toRowsJson = (
    input: IssuedInvoiceInput,
): Prisma.InputJsonValue | undefined =>
    input.rows?.length
        ? (input.rows as unknown as Prisma.InputJsonValue)
        : undefined;

/** Поля, одинаковые при создании строки и при её обновлении. */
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
    fileUrl: input.fileUrl ?? null,
});

@Injectable()
export class KonstructorInvoicePrismaRepository
    implements KonstructorInvoiceRepository
{
    constructor(private readonly prisma: PrismaService) {}

    async upsertIssued(input: IssuedInvoiceInput): Promise<IssuedInvoice> {
        const writable = toWritableFields(input);
        const now = new Date();
        const row = await this.prisma.konstructorInvoice.upsert({
            where: {
                providerRqId_number: {
                    providerRqId: convertToBigint(input.providerRqId),
                    number: input.number,
                },
            },
            create: {
                id: randomUUID(),
                createdAt: now,
                updatedAt: now,
                portalId: convertToBigint(input.portalId),
                providerRqId: convertToBigint(input.providerRqId),
                number: input.number,
                status: INVOICE_STATUS.issued,
                ...writable,
            },
            // пересборка того же номера: состав мог измениться, оплату не трогаем
            update: { updatedAt: now, ...writable },
        });
        return toIssuedInvoice(row);
    }

    async findById(id: string): Promise<IssuedInvoice | null> {
        const row = await this.prisma.konstructorInvoice.findUnique({
            where: { id },
        });
        return row ? toIssuedInvoice(row) : null;
    }

    async findIssued(
        providerRqId: number,
        number: string,
    ): Promise<IssuedInvoice | null> {
        const row = await this.prisma.konstructorInvoice.findUnique({
            where: {
                providerRqId_number: {
                    providerRqId: convertToBigint(providerRqId),
                    number,
                },
            },
        });
        return row ? toIssuedInvoice(row) : null;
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
            orderBy: { issuedAt: 'desc' },
        });
        return rows.map(toIssuedInvoice);
    }

    async findCandidatesByInnAndSum(
        portalId: number,
        clientInn: string,
        sum: number,
    ): Promise<IssuedInvoice[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: {
                portalId: convertToBigint(portalId),
                clientInn,
                sum,
                status: INVOICE_STATUS.issued,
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
                status: INVOICE_STATUS.paid,
            },
            orderBy: { paidAt: 'desc' },
        });
        return rows.map(toIssuedInvoice);
    }

    async markPaid(
        id: string,
        paidAt: Date,
        paidSum: number,
    ): Promise<IssuedInvoice | null> {
        return this.updateStatus(id, {
            status: INVOICE_STATUS.paid,
            paidAt,
            paidSum,
        });
    }

    async markCancelled(id: string): Promise<IssuedInvoice | null> {
        return this.updateStatus(id, {
            status: INVOICE_STATUS.cancelled,
            paidAt: null,
            paidSum: null,
        });
    }

    async markUnpaid(id: string): Promise<IssuedInvoice | null> {
        return this.updateStatus(id, {
            status: INVOICE_STATUS.issued,
            paidAt: null,
            paidSum: null,
        });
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
