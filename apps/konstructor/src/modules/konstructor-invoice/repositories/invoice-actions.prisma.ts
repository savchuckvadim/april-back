import { PrismaService } from '@lib/core';
import { Prisma } from 'generated/prisma';
import {
    INVOICE_ACTION_DENIAL,
    INVOICE_STATUS,
    InvoiceActionResult,
    InvoicePaymentFootprint,
} from '../type/konstructor-invoice.type';
import { toIssuedInvoice } from '../lib/to-issued-invoice';
import {
    cancelDenial,
    removeDenial,
    restoreDenial,
} from '../lib/invoice-actions';

/**
 * Транзакции действий над строкой счёта идут под READ COMMITTED: после
 * `SELECT ... FOR UPDATE` каждое чтение видит уже закоммиченное. Под
 * REPEATABLE READ (умолчание InnoDB) снимок фиксировался бы первым обычным
 * чтением и замок не защищал бы от параллельной записи.
 */
export const ROW_LOCK_TX_OPTIONS = {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
} as const;

/** Возврат аннулированного счёта в работу: статус и след аннулирования. */
export const RESTORED_FIELDS = {
    status: INVOICE_STATUS.issued,
    cancelledAt: null,
    cancelledByUserId: null,
} as const;

/**
 * Блокировка строк счетов до конца транзакции (SELECT ... FOR UPDATE):
 * аннулирование, удаление и раскладка оплаты по одному счёту идут по очереди.
 * Идентификаторы идут параметрами; порядок по id один у всех, чтобы
 * параллельные транзакции не ждали друг друга по кругу.
 */
export const lockInvoices = async (
    tx: Prisma.TransactionClient,
    ids: readonly string[],
): Promise<void> => {
    if (!ids.length) {
        return;
    }
    const sorted = [...new Set(ids)].sort();
    await tx.$queryRaw`SELECT id FROM konstructor_invoices WHERE id IN (${Prisma.join(sorted)}) FOR UPDATE`;
};

const notFound = (): InvoiceActionResult => ({
    ok: false,
    denial: INVOICE_ACTION_DENIAL.notFound,
});

/** Есть ли у счёта активные доли платежей 1С (внутри транзакции действия). */
const hasActiveAllocations = async (
    tx: Prisma.TransactionClient,
    invoiceId: string,
): Promise<boolean> =>
    (await tx.onecPaymentAllocation.count({
        where: { invoiceId, releasedAt: null },
    })) > 0;

/**
 * Есть ли у счёта история оплат: любая доля (в том числе снятая) или
 * операция 1С со ссылкой на счёт.
 */
const hasPaymentHistory = async (
    tx: Prisma.TransactionClient,
    invoiceId: string,
): Promise<boolean> => {
    const [allocations, operations] = await Promise.all([
        tx.onecPaymentAllocation.count({ where: { invoiceId } }),
        tx.onecPayment.count({ where: { invoiceId } }),
    ]);
    return allocations + operations > 0;
};

/**
 * Действия менеджера над счётом журнала (аннулировать, вернуть, удалить) и
 * следы оплат для списка. Вынесено из основного репозитория: у каждого
 * действия своя транзакция с замком строки.
 */
export class InvoiceActionsPrisma {
    constructor(private readonly prisma: PrismaService) {}

    async footprint(
        invoiceIds: readonly string[],
    ): Promise<InvoicePaymentFootprint> {
        if (!invoiceIds.length) {
            return { active: new Set(), history: new Set() };
        }
        const ids = [...invoiceIds];
        const [allocations, operations] = await Promise.all([
            this.prisma.onecPaymentAllocation.findMany({
                where: { invoiceId: { in: ids } },
                select: { invoiceId: true, releasedAt: true },
            }),
            this.prisma.onecPayment.findMany({
                where: { invoiceId: { in: ids } },
                select: { invoiceId: true },
            }),
        ]);
        const history = new Set<string>(allocations.map(row => row.invoiceId));
        for (const row of operations) {
            if (row.invoiceId) {
                history.add(row.invoiceId);
            }
        }
        const active = new Set<string>(
            allocations
                .filter(row => !row.releasedAt)
                .map(row => row.invoiceId),
        );
        return { active, history };
    }

    async cancel(
        id: string,
        userId: number | null,
    ): Promise<InvoiceActionResult> {
        return this.prisma.$transaction(async tx => {
            await lockInvoices(tx, [id]);
            const row = await tx.konstructorInvoice.findUnique({
                where: { id },
            });
            if (!row) {
                return notFound();
            }
            const current = toIssuedInvoice(row);
            const denial = cancelDenial(
                current,
                await hasActiveAllocations(tx, id),
            );
            if (denial) {
                return { ok: false, denial, invoice: current };
            }
            const now = new Date();
            const updated = await tx.konstructorInvoice.update({
                where: { id },
                data: {
                    status: INVOICE_STATUS.cancelled,
                    cancelledAt: now,
                    cancelledByUserId: userId,
                    paidAt: null,
                    paidSum: null,
                    updatedAt: now,
                },
            });
            return { ok: true, invoice: toIssuedInvoice(updated) };
        }, ROW_LOCK_TX_OPTIONS);
    }

    async restore(id: string): Promise<InvoiceActionResult> {
        return this.prisma.$transaction(async tx => {
            await lockInvoices(tx, [id]);
            const row = await tx.konstructorInvoice.findUnique({
                where: { id },
            });
            if (!row) {
                return notFound();
            }
            const current = toIssuedInvoice(row);
            const denial = restoreDenial(current);
            if (denial) {
                return { ok: false, denial, invoice: current };
            }
            const updated = await tx.konstructorInvoice.update({
                where: { id },
                data: { ...RESTORED_FIELDS, updatedAt: new Date() },
            });
            return { ok: true, invoice: toIssuedInvoice(updated) };
        }, ROW_LOCK_TX_OPTIONS);
    }

    async remove(id: string): Promise<InvoiceActionResult> {
        return this.prisma.$transaction(async tx => {
            await lockInvoices(tx, [id]);
            const row = await tx.konstructorInvoice.findUnique({
                where: { id },
            });
            if (!row) {
                return notFound();
            }
            const invoice = toIssuedInvoice(row);
            const denial = removeDenial(
                invoice,
                await hasPaymentHistory(tx, id),
            );
            if (denial) {
                return { ok: false, denial, invoice };
            }
            await tx.konstructorInvoice.delete({ where: { id } });
            // удалена текущая версия номера: предыдущая снова текущая
            if (!row.supersededAt) {
                const previous = await tx.konstructorInvoice.findFirst({
                    where: {
                        providerRqId: row.providerRqId,
                        number: row.number,
                    },
                    orderBy: { version: 'desc' },
                });
                if (previous?.supersededAt) {
                    await tx.konstructorInvoice.update({
                        where: { id: previous.id },
                        data: { supersededAt: null, updatedAt: new Date() },
                    });
                }
            }
            return { ok: true, invoice };
        }, ROW_LOCK_TX_OPTIONS);
    }
}
