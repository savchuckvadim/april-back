import { INVOICE_STATUS } from '@app/konstructor/modules/konstructor-invoice';
import type {
    InvoiceActionFlags,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';

/** Что нужно журналу для аннулирования. */
export interface InvoiceCancelPort {
    /** Счета сделки портала одним запросом. */
    findByDeal(
        portalId: number,
        dealId: number,
    ): Promise<Array<{ invoice: IssuedInvoice; actions: InvoiceActionFlags }>>;
    cancel(id: string, userId: number | null): Promise<IssuedInvoice>;
}

export interface CancelPreviousContext {
    readonly portalId: number;
    readonly dealId: number;
    /** Автор аннулирования: пользователь сессии. */
    readonly actorUserId: number | null;
    /** Только что выданные счета: их аннулировать нельзя. */
    readonly issuedIds: ReadonlySet<string>;
}

const reasonOf = (error: unknown): string =>
    error instanceof Error && error.message
        ? error.message
        : 'неизвестная ошибка';

/**
 * Аннулировать прежние счета после выдачи нового. Счета сделки читаются
 * одним запросом, и аннулируются только те, что в этой сделке этого портала.
 * Любой отказ (оплачен, чужой, не найден, сбой) идёт в предупреждения и
 * выдачу нового счёта не отменяет. Уже аннулированный счёт пропускается:
 * цель достигнута.
 */
export const cancelPreviousInvoices = async (
    journal: InvoiceCancelPort,
    ids: readonly string[],
    context: CancelPreviousContext,
): Promise<string[]> => {
    const warnings: string[] = [];
    const inDeal = new Map(
        (await journal.findByDeal(context.portalId, context.dealId)).map(
            ({ invoice }) => [invoice.id, invoice] as const,
        ),
    );
    for (const id of new Set(ids)) {
        if (context.issuedIds.has(id)) {
            warnings.push(
                `Счёт ${id} не аннулирован: это счёт, выданный сейчас`,
            );
            continue;
        }
        const invoice = inDeal.get(id);
        if (!invoice) {
            warnings.push(`Счёт ${id} не аннулирован: он не найден в сделке`);
            continue;
        }
        if (invoice.status === INVOICE_STATUS.cancelled) continue;
        try {
            await journal.cancel(id, context.actorUserId);
        } catch (error) {
            warnings.push(
                `Счёт № ${invoice.number} не аннулирован: ${reasonOf(error)}`,
            );
        }
    }
    return warnings;
};
