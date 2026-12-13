import { IssuedInvoice } from '../type/konstructor-invoice.type';

/** Сумма в рублях для людей: «45 000 ₽». */
const formatSum = (sum: number): string =>
    `${new Intl.NumberFormat('ru-RU').format(Math.round(sum))} ₽`;

/**
 * Счёт одной строкой для лога, ленты сделки и личного сообщения менеджеру:
 * «№ 112-551: Офис, Интернет 3 ОД, 45 000 ₽». Набор для сравнения назван
 * отдельно: по одной сделке счета выставляют и по общему набору, и по нему.
 */
export const describeIssuedInvoice = (
    invoice: Pick<
        IssuedInvoice,
        | 'number'
        | 'complectTitle'
        | 'supplyTitle'
        | 'setKind'
        | 'setIndex'
        | 'sum'
    >,
): string => {
    const parts = [
        invoice.complectTitle,
        invoice.supplyTitle,
        invoice.setKind === 'alternative'
            ? `набор для сравнения${invoice.setIndex === null ? '' : ` № ${invoice.setIndex + 1}`}`
            : null,
        formatSum(invoice.sum),
    ].filter((part): part is string => Boolean(part && part.trim()));

    return `№ ${invoice.number}: ${parts.join(', ')}`;
};
