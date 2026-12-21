import { formatSaleSourceField } from '@lib/shared/lib/deal-finance/sale-source-field';
import type { SaleSourceDeal } from './sale-source-deal.writer';

/** Что известно о записи «Продажа», чью сделку ищем. */
export interface SaleSourceDealPickInput {
    /** Выигранные сделки «ОП Основная» среди привязок записи. */
    readonly candidates: readonly SaleSourceDeal[];
    /** Источники записи ДО этой правки (в порядке каталога). */
    readonly before: readonly string[];
    /** Местный день события записи `YYYY-MM-DD`; нет — null. */
    readonly eventDay: string | null;
}

/** Ровно один — он; ноль или несколько — null (не угадываем). */
const single = (deals: readonly SaleSourceDeal[]): SaleSourceDeal | null =>
    deals.length === 1 ? deals[0] : null;

/**
 * Сделка, в которую пишутся источники продажи записи (решение 21.12.2026:
 * никогда не угадывать — у повторной продажи к записи привязаны две
 * выигранные основные, и запись в чужую испортила бы прошлую продажу):
 *  1) кандидат, в поле которого сейчас ровно источники записи ДО правки
 *     (непустые) — эту сделку записала сама запись;
 *  2) иначе — единственный кандидат, закрытый в местный день события;
 *  3) иначе — единственный кандидат вообще.
 * Не осталось ни одного или осталось несколько — null: не пишем.
 */
export function pickSaleSourceDeal(
    input: SaleSourceDealPickInput,
): SaleSourceDeal | null {
    const { candidates } = input;
    if (input.before.length) {
        const written = formatSaleSourceField(input.before);
        const own = single(
            candidates.filter(
                deal => formatSaleSourceField(deal.current) === written,
            ),
        );
        if (own) return own;
    }
    if (input.eventDay) {
        const sameDay = single(
            candidates.filter(deal => deal.closeDay === input.eventDay),
        );
        if (sameDay) return sameDay;
    }
    return single(candidates);
}
