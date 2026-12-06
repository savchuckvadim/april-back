import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core';
import { convertToBigint, PageSlice, PageWindow } from '@lib/shared';
import { Prisma } from 'generated/prisma';
import {
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentInput,
    OnecPaymentFilter,
    OnecPaymentRecord,
    OnecPaymentResult,
} from '../type/onec-payment.type';
import { toOnecPaymentRecord } from '../lib/to-onec-payment-record';
import { parseOnecDate } from '../lib/parse-onec-date';
import { OnecPaymentRepository } from './onec-payment.repository';

/** Повтор вставки по уникальному ключу: другой запрос 1С успел раньше. */
const isUniqueViolation = (error: unknown): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002';

@Injectable()
export class OnecPaymentPrismaRepository implements OnecPaymentRepository {
    constructor(private readonly prisma: PrismaService) {}

    async accept(
        portalId: number,
        input: OnecPaymentInput,
    ): Promise<{ record: OnecPaymentRecord; created: boolean }> {
        const existing = await this.findByKey(portalId, input);
        if (existing) {
            return { record: existing, created: false };
        }
        const now = new Date();
        try {
            const row = await this.prisma.onecPayment.create({
                data: {
                    id: randomUUID(),
                    createdAt: now,
                    updatedAt: now,
                    portalId: convertToBigint(portalId),
                    paymentId: input.paymentId,
                    status: input.status,
                    number: input.number ?? null,
                    paymentDate: parseOnecDate(input.date),
                    inn: input.inn ?? null,
                    orgInn: input.orgInn ?? null,
                    sum: input.sum,
                    purpose: input.purpose ?? null,
                    state: ONEC_PAYMENT_STATE.queued,
                    raw: input as unknown as Prisma.InputJsonValue,
                },
            });
            return { record: toOnecPaymentRecord(row), created: true };
        } catch (error) {
            if (!isUniqueViolation(error)) {
                throw error;
            }
            const raced = await this.findByKey(portalId, input);
            if (!raced) {
                throw error;
            }
            return { record: raced, created: false };
        }
    }

    async findById(id: string): Promise<OnecPaymentRecord | null> {
        const row = await this.prisma.onecPayment.findUnique({
            where: { id },
        });
        return row ? toOnecPaymentRecord(row) : null;
    }

    async findForPortal(
        portalId: number,
        id: string,
    ): Promise<OnecPaymentRecord | null> {
        const row = await this.prisma.onecPayment.findFirst({
            where: { id, portalId: convertToBigint(portalId) },
        });
        return row ? toOnecPaymentRecord(row) : null;
    }

    async list(
        portalId: number,
        filter: OnecPaymentFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecPaymentRecord>> {
        const where = {
            portalId: convertToBigint(portalId),
            ...(filter.state ? { state: filter.state } : {}),
            ...(filter.from ? { createdAt: { gte: filter.from } } : {}),
        };
        const [rows, total] = await Promise.all([
            this.prisma.onecPayment.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: window.skip,
                take: window.take,
            }),
            this.prisma.onecPayment.count({ where }),
        ]);
        return { items: rows.map(toOnecPaymentRecord), total };
    }

    async findMatchedPayment(
        portalId: number,
        paymentId: string,
    ): Promise<OnecPaymentRecord | null> {
        const row = await this.prisma.onecPayment.findFirst({
            where: {
                portalId: convertToBigint(portalId),
                paymentId,
                status: ONEC_PAYMENT_STATUS.paid,
                invoiceId: { not: null },
            },
            orderBy: { createdAt: 'desc' },
        });
        return row ? toOnecPaymentRecord(row) : null;
    }

    async saveResult(id: string, result: OnecPaymentResult): Promise<void> {
        const now = new Date();
        await this.prisma.onecPayment.update({
            where: { id },
            data: {
                state: result.state,
                matchType: result.matchType,
                invoiceId: result.invoiceId,
                error: result.error,
                processedAt: now,
                updatedAt: now,
            },
        });
    }

    private async findByKey(
        portalId: number,
        input: OnecPaymentInput,
    ): Promise<OnecPaymentRecord | null> {
        const row = await this.prisma.onecPayment.findUnique({
            where: {
                portalId_paymentId_status: {
                    portalId: convertToBigint(portalId),
                    paymentId: input.paymentId,
                    status: input.status,
                },
            },
        });
        return row ? toOnecPaymentRecord(row) : null;
    }
}
