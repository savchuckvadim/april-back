import { sameSaleSourceSet } from '@lib/shared/lib/deal-finance/sale-source-field';
import type { SaleSourceDeal } from './sale-source-deal.writer';

/** Что известно о записи «Продажа», чью сделку ищем. */
export interface SaleSourceDealPickInput {
    /** Все сделки «ОП Основная» среди привязок записи, любой стадии. */
    readonly candidates: readonly SaleSourceDeal[];
    /**
     * Источники записи ДО этой правки — и те, что уже ушли из каталога
     * (поле сделки писалось при каталоге своего дня).
     */
    readonly before: readonly string[];
    /** Местный день события записи `YYYY-MM-DD`; нет — null. */
    readonly eventDay: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Соседний день `YYYY-MM-DD` (±1); не разобралось — null. */
function shiftDay(day: string, delta: number): string | null {
    const parts = ISO_DAY.exec(day);
    if (!parts) return null;
    const start = Date.UTC(
        Number(parts[1]),
        Number(parts[2]) - 1,
        Number(parts[3]),
    );
    return new Date(start + delta * DAY_MS).toISOString().slice(0, 10);
}

/** Ровно одна — она; ноль или несколько — null (не угадываем). */
const single = (deals: readonly SaleSourceDeal[]): SaleSourceDeal | null =>
    deals.length === 1 ? deals[0] : null;

/** Сделки, в поле которых сейчас ровно источники записи до правки. */
const holdingBefore = (
    deals: readonly SaleSourceDeal[],
    before: readonly string[],
): SaleSourceDeal[] =>
    deals.filter(deal => sameSaleSourceSet(deal.current, before));

/** Продажи дня события: одна — она; несколько — по источникам до правки. */
function pickSameDay(
    sales: readonly SaleSourceDeal[],
    before: readonly string[],
): SaleSourceDeal | null {
    if (sales.length === 1) return sales[0];
    return before.length ? single(holdingBefore(sales, before)) : null;
}

/**
 * ±1 день — только сдвиг пояса около полуночи: в день события нет ни одной
 * основной сделки. Источники до правки есть — поле кандидата обязано с
 * ними совпасть, даже если кандидат один (соседний день может быть
 * прошлой продажей клиента).
 */
function pickShiftedDay(
    deals: readonly SaleSourceDeal[],
    eventDay: string,
    before: readonly string[],
): SaleSourceDeal | null {
    const days = [shiftDay(eventDay, -1), shiftDay(eventDay, 1)];
    const sales = deals.filter(
        deal =>
            deal.won && deal.closeDay !== null && days.includes(deal.closeDay),
    );
    return single(before.length ? holdingBefore(sales, before) : sales);
}

/**
 * Сделка, в которую пишутся источники продажи записи (решение 21.12.2026,
 * окончательное: никогда не угадывать — у повторной продажи к записи
 * привязана и прошлая выигранная основная, запись в неё испортила бы
 * прошлую продажу). День закрытия — как в «Финансах» (дата CLOSEDATE).
 *  1) выигранные, закрытые в местный день события: одна — она; несколько
 *     (две продажи в один день) — та, где ровно источники до правки
 *     (непустые, порядок не важен); не одна — null;
 *  2) в день события есть основная, но не выигранная — своя сделка
 *     известна и не продана: null, без поиска по соседним дням;
 *  3) в день события сделок нет — выигранные за день до или после (сдвиг
 *     пояса): та же проверка, но при непустых источниках до правки поле
 *     обязано совпасть и у единственной;
 *  4) иначе — null: сделку не определить, не пишем.
 */
export function pickSaleSourceDeal(
    input: SaleSourceDealPickInput,
): SaleSourceDeal | null {
    const { candidates, before, eventDay } = input;
    if (!eventDay) return null;
    const onDay = candidates.filter(deal => deal.closeDay === eventDay);
    const sales = onDay.filter(deal => deal.won);
    if (sales.length) return pickSameDay(sales, before);
    if (onDay.length) return null;
    return pickShiftedDay(candidates, eventDay, before);
}
