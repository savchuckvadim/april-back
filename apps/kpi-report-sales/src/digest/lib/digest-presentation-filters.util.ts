/**
 * Фильтры `crm.deal.list` презентаций и продаж дня (чистые функции).
 *
 * Сделки «ОП Презентации» попадают в день по любой из дат: назначена на
 * день (next_pres_plan_date), проведена (last_pres_done_date), создана,
 * сменила стадию (MOVED_TIME). OR в фильтре crm.deal.list нет — до четырёх
 * выборок, объединение по ID. UF-даты — строкой `DD.MM.YYYY 00:00:00`,
 * системные — ISO без пояса (как раньше).
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestDealFields } from './digest-deal-fields.util';
import { dayBounds } from './digest-period.util';

/** Семантика стадии «успех» (выигранная сделка). */
const WON_STAGE_SEMANTIC = 'S';

/** Время начала суток в границах фильтров дня. */
const DAY_START_TIME = '00:00:00';

/** Фильтры выборок презентаций дня (в порядке объединения по ID). */
export function presentationDayFilters(
    fields: DigestDealFields,
    date: IsoDate,
): Record<string, unknown>[] {
    if (!fields.presCategoryId) return [];
    const { uf } = fields;
    const bounds = dayBounds(date);
    const ufFrom = `${bounds.bitrixFrom} ${DAY_START_TIME}`;
    const ufTo = `${bounds.bitrixTo} ${DAY_START_TIME}`;
    const isoFrom = `${date}T${DAY_START_TIME}`;
    const isoTo = `${bounds.nextDate}T${DAY_START_TIME}`;
    const filters: Record<string, unknown>[] = [];
    if (uf.nextPresPlanDate) {
        filters.push({
            [`>=${uf.nextPresPlanDate}`]: ufFrom,
            [`<${uf.nextPresPlanDate}`]: ufTo,
        });
    }
    if (uf.lastPresDoneDate) {
        filters.push({
            [`>=${uf.lastPresDoneDate}`]: ufFrom,
            [`<${uf.lastPresDoneDate}`]: ufTo,
        });
    }
    filters.push({ '>=DATE_CREATE': isoFrom, '<DATE_CREATE': isoTo });
    filters.push({ '>=MOVED_TIME': isoFrom, '<MOVED_TIME': isoTo });
    return filters.map(filter => ({
        CATEGORY_ID: fields.presCategoryId,
        ...filter,
    }));
}

/** Продажи дня: выигранные в этот день сделки «ОП Основная». */
export function salesDayFilter(
    fields: DigestDealFields,
    date: IsoDate,
): Record<string, unknown> | null {
    if (!fields.baseCategoryId) return null;
    return {
        CATEGORY_ID: fields.baseCategoryId,
        STAGE_SEMANTIC_ID: WON_STAGE_SEMANTIC,
        '>=CLOSEDATE': date,
        '<CLOSEDATE': dayBounds(date).nextDate,
    };
}

/** Презентации продаж: связь to_base_sales — и `ID`, и `D_ID` сделки. */
export function salePresentationsFilter(
    fields: DigestDealFields,
    saleIds: readonly number[],
): Record<string, unknown> | null {
    const key = fields.uf.toBaseSales;
    if (!key || !fields.presCategoryId || !saleIds.length) return null;
    return {
        CATEGORY_ID: fields.presCategoryId,
        [key]: saleIds.flatMap(id => [String(id), `D_${id}`]),
    };
}
