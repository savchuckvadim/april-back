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
import { samePaymentPayload } from '../lib/same-payment-payload';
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
    ): Promise<{
        record: OnecPaymentRecord;
        created: boolean;
        reopened: boolean;
    }> {
        const existingRow = await this.findRowByKey(portalId, input);
        const existing = existingRow ? toOnecPaymentRecord(existingRow) : null;
        if (existing) {
            // перепроведение после противоположного статуса или исправленный документ
            if (
                (await this.isSuperseded(portalId, existing)) ||
                (existing.status === ONEC_PAYMENT_STATUS.paid &&
                    !samePaymentPayload(existingRow?.raw, input))
            ) {
                return {
                    record: await this.reopen(existing.id, input),
                    created: false,
                    reopened: true,
                };
            }
            return { record: existing, created: false, reopened: false };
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
            return {
                record: toOnecPaymentRecord(row),
                created: true,
                reopened: false,
            };
        } catch (error) {
            if (!isUniqueViolation(error)) {
                throw error;
            }
            const raced = await this.findByKey(portalId, input);
            if (!raced) {
                throw error;
            }
            return { record: raced, created: false, reopened: false };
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

    async findMatchedPaid(portalId: number): Promise<OnecPaymentRecord[]> {
        const rows = await this.prisma.onecPayment.findMany({
            where: {
                portalId: convertToBigint(portalId),
                status: ONEC_PAYMENT_STATUS.paid,
                invoiceId: { not: null },
                state: {
                    in: [
                        ONEC_PAYMENT_STATE.matched,
                        ONEC_PAYMENT_STATE.resolved,
                    ],
                },
            },
            orderBy: { createdAt: 'asc' },
        });
        return rows.map(toOnecPaymentRecord);
    }

    async hasCancelSince(
        portalId: number,
        paymentId: string,
        since: Date | null,
    ): Promise<boolean> {
        const row = await this.prisma.onecPayment.findFirst({
            where: {
                portalId: convertToBigint(portalId),
                paymentId,
                status: ONEC_PAYMENT_STATUS.cancelled,
                ...(since ? { createdAt: { gte: since } } : {}),
            },
            select: { id: true },
        });
        return row !== null;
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

    /**
     * После этой строки по тому же платежу 1С пришла строка с противоположным
     * статусом (оплата → отмена → снова оплата). Время хранится с точностью
     * до секунды: равное время тоже считается «после».
     */
    private async isSuperseded(
        portalId: number,
        record: OnecPaymentRecord,
    ): Promise<boolean> {
        if (!record.receivedAt) return false;
        const opposite =
            record.status === ONEC_PAYMENT_STATUS.paid
                ? ONEC_PAYMENT_STATUS.cancelled
                : ONEC_PAYMENT_STATUS.paid;
        const later = await this.prisma.onecPayment.findFirst({
            where: {
                portalId: convertToBigint(portalId),
                paymentId: record.paymentId,
                status: opposite,
                createdAt: { gte: record.receivedAt },
            },
            select: { id: true },
        });
        return later !== null;
    }

    /**
     * Открыть строку заново: данные нового запроса, время приёма — сейчас,
     * итог прежней обработки стирается (счёт ищется с нуля).
     */
    private async reopen(
        id: string,
        input: OnecPaymentInput,
    ): Promise<OnecPaymentRecord> {
        const now = new Date();
        const row = await this.prisma.onecPayment.update({
            where: { id },
            data: {
                createdAt: now,
                updatedAt: now,
                number: input.number ?? null,
                paymentDate: parseOnecDate(input.date),
                inn: input.inn ?? null,
                orgInn: input.orgInn ?? null,
                sum: input.sum,
                purpose: input.purpose ?? null,
                state: ONEC_PAYMENT_STATE.queued,
                matchType: null,
                invoiceId: null,
                error: null,
                processedAt: null,
                raw: input as unknown as Prisma.InputJsonValue,
            },
        });
        return toOnecPaymentRecord(row);
    }

    private async findByKey(
        portalId: number,
        input: OnecPaymentInput,
    ): Promise<OnecPaymentRecord | null> {
        const row = await this.findRowByKey(portalId, input);
        return row ? toOnecPaymentRecord(row) : null;
    }

    private findRowByKey(portalId: number, input: OnecPaymentInput) {
        return this.prisma.onecPayment.findUnique({
            where: {
                portalId_paymentId_status: {
                    portalId: convertToBigint(portalId),
                    paymentId: input.paymentId,
                    status: input.status,
                },
            },
        });
    }
}
