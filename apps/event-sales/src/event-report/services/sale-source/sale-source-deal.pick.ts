import { formatSaleSourceField } from '@lib/shared/lib/deal-finance/sale-source-field';
import type { SaleSourceDeal } from './sale-source-deal.writer';

/** Что известно о записи «Продажа», чью сделку ищем. */
export interface SaleSourceDealPickInput {
    /** Все сделки «ОП Основная» среди привязок записи, любой стадии. */
    readonly candidates: readonly SaleSourceDeal[];
    /** Источники записи ДО этой правки (в порядке каталога). */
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

/** Выигранные сделки, закрытые в один из этих дней. */
function wonClosedOn(
    deals: readonly SaleSourceDeal[],
    days: readonly (string | null)[],
): SaleSourceDeal[] {
    return deals.filter(
        deal =>
            deal.won && deal.closeDay !== null && days.includes(deal.closeDay),
    );
}

/**
 * Кандидаты — выигранные в местный день события; таких нет — в соседние
 * дни (±1: граница пояса около полуночи).
 */
function sameDaySales(
    deals: readonly SaleSourceDeal[],
    eventDay: string,
): SaleSourceDeal[] {
    const exact = wonClosedOn(deals, [eventDay]);
    if (exact.length) return exact;
    return wonClosedOn(deals, [shiftDay(eventDay, -1), shiftDay(eventDay, 1)]);
}

/**
 * Сделка, в которую пишутся источники продажи записи (решение 21.12.2026,
 * окончательное: никогда не угадывать — у повторной продажи к записи
 * привязана и прошлая выигранная основная, запись в неё испортила бы
 * прошлую продажу):
 *  1) кандидаты — выигранные сделки, закрытые в местный день события
 *     записи; нет таких — в день до или после (±1);
 *  2) кандидат один — он;
 *  3) несколько (две продажи в один день) — тот, в поле которого сейчас
 *     ровно источники записи ДО правки (непустые); такой не один — null;
 *  4) кандидатов нет — null: сделку не определить, не пишем.
 * Правила «единственная сделка вообще» и сверки значения вне кандидатов
 * дня нет.
 */
export function pickSaleSourceDeal(
    input: SaleSourceDealPickInput,
): SaleSourceDeal | null {
    if (!input.eventDay) return null;
    const sales = sameDaySales(input.candidates, input.eventDay);
    if (sales.length === 1) return sales[0];
    if (!sales.length || !input.before.length) return null;
    const written = formatSaleSourceField(input.before);
    const own = sales.filter(
        deal => formatSaleSourceField(deal.current) === written,
    );
    return own.length === 1 ? own[0] : null;
}
