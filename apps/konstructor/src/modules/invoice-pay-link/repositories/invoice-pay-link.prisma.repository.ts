import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PrismaService } from '@lib/core';
import { bigintConvertToNumber, convertToBigint } from '@lib/shared';
import type { KonstructorInvoicePayLink } from 'generated/prisma';
import {
    PAY_LINK_STATUS,
    type InvoicePayLink,
    type InvoicePayLinkSaveInput,
    type PayLinkStatus,
} from '../type/invoice-pay-link.type';
import { InvoicePayLinkRepository } from './invoice-pay-link.repository';

const toStatus = (value: string): PayLinkStatus =>
    value === PAY_LINK_STATUS.pending || value === PAY_LINK_STATUS.paid
        ? value
        : PAY_LINK_STATUS.unknown;

const toDomain = (row: KonstructorInvoicePayLink): InvoicePayLink => ({
    id: row.id,
    portalId: bigintConvertToNumber(row.portalId),
    invoiceId: row.invoiceId,
    provider: row.provider,
    siteKey: row.siteKey,
    externalId: row.externalId,
    payUrl: row.payUrl,
    qrUrl: row.qrUrl,
    status: toStatus(row.status),
    customerEmail: row.customerEmail,
    amount: row.amount.toNumber(),
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? row.createdAt ?? new Date(0),
});

@Injectable()
export class InvoicePayLinkPrismaRepository extends InvoicePayLinkRepository {
    constructor(private readonly prisma: PrismaService) {
        super();
    }

    async findByInvoice(
        invoiceId: string,
        provider: string,
    ): Promise<InvoicePayLink | null> {
        const row = await this.prisma.konstructorInvoicePayLink.findUnique({
            where: {
                invoiceId_provider: { invoiceId, provider },
            },
        });
        return row ? toDomain(row) : null;
    }

    async findByInvoices(
        invoiceIds: readonly string[],
    ): Promise<Map<string, InvoicePayLink>> {
        const result = new Map<string, InvoicePayLink>();
        if (invoiceIds.length === 0) return result;
        const rows = await this.prisma.konstructorInvoicePayLink.findMany({
            where: { invoiceId: { in: [...invoiceIds] } },
            orderBy: { createdAt: 'asc' },
        });
        // свежие записываются позже и перекрывают прежние
        for (const row of rows) {
            result.set(row.invoiceId, toDomain(row));
        }
        return result;
    }

    async create(
        input: InvoicePayLinkSaveInput,
    ): Promise<{ link: InvoicePayLink; created: boolean }> {
        const now = new Date();
        try {
            const row = await this.prisma.konstructorInvoicePayLink.create({
                data: {
                    id: randomUUID(),
                    portalId: convertToBigint(input.portalId),
                    invoiceId: input.invoiceId,
                    provider: input.provider,
                    siteKey: input.siteKey,
                    externalId: input.externalId,
                    payUrl: input.payUrl,
                    qrUrl: input.qrUrl,
                    status: input.status,
                    customerEmail: input.customerEmail,
                    amount: input.amount,
                    createdByUserId: input.createdByUserId,
                    createdAt: now,
                    updatedAt: now,
                },
            });
            return { link: toDomain(row), created: true };
        } catch (error) {
            const duplicate =
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002';
            if (!duplicate) throw error;
            const existing = await this.findByInvoice(
                input.invoiceId,
                input.provider,
            );
            if (!existing) throw error;
            return { link: existing, created: false };
        }
    }
}
