import { IssuedInvoice } from '../type/konstructor-invoice.type';
import { describeIssuedInvoice } from './describe-issued-invoice';

const paidText = (invoice: IssuedInvoice): string =>
    invoice.status === 'paid'
        ? `оплачен${invoice.paidSum !== null ? ` на ${invoice.paidSum}` : ''}${invoice.paidAt ? ` ${invoice.paidAt.toISOString().slice(0, 10)}` : ''}`
        : invoice.status;

/**
 * Запись счёта в журнал для журнала обмена: новый номер или пересборка того
 * же номера. При пересборке видно, что поменялось, и отдельно — что оплата
 * сохранилась: строка обновляется, отметка об оплате не трогается.
 */
export const describeJournalWrite = (
    previous: IssuedInvoice | null,
    current: IssuedInvoice,
): string => {
    const head = `${describeIssuedInvoice(current)}, сделка ${current.dealId}, клиент ${current.clientInn ?? '—'}, статус ${paidText(current)}`;
    if (!previous) {
        return `новый счёт ${head} (${current.id})`;
    }
    const changes = [
        previous.dealId !== current.dealId
            ? `сделка ${previous.dealId} → ${current.dealId}`
            : null,
        previous.sum !== current.sum
            ? `сумма ${previous.sum} → ${current.sum}`
            : null,
        (previous.complectTitle ?? '') !== (current.complectTitle ?? '')
            ? `комплект «${previous.complectTitle ?? '—'}» → «${current.complectTitle ?? '—'}»`
            : null,
        (previous.supplyTitle ?? '') !== (current.supplyTitle ?? '')
            ? `поставка «${previous.supplyTitle ?? '—'}» → «${current.supplyTitle ?? '—'}»`
            : null,
    ].filter(Boolean);
    const paidKept =
        current.status === 'paid' && previous.sum !== current.sum
            ? `\n⚠ счёт был оплачен на ${current.paidSum ?? '—'}, после пересборки сумма ${current.sum}: отметка об оплате сохранена`
            : '';
    return (
        `пересборка того же номера ${head} (строка ${current.id} перезаписана)` +
        `\nизменилось: ${changes.length ? changes.join('; ') : 'ничего из суммы, сделки, комплекта и поставки'}` +
        paidKept
    );
};
