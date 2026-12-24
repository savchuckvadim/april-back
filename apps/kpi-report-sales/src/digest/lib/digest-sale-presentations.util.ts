/**
 * Презентации продаж дня: выборки сделок «ОП Презентации» по связи
 * to_base_sales с продажами дня и раскладка ответа по продажам. Чистые
 * функции — выборки уходят общей пачкой загрузчика презентаций.
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_DEALS_CAP } from '../constants/digest.const';
import type { KpiDigestSaleDto } from '../dto/digest-presentations.dto';
import { chunk } from './digest-batch.util';
import type {
    CursorListQuery,
    CursorListResult,
} from './digest-cursor-lists.util';
import {
    dealText,
    digestDealSelect,
    type DigestDealFields,
} from './digest-deal-fields.util';
import {
    linkedDealId,
    mapPresentationDeal,
} from './digest-presentation.mapper';
import { salePresentationsFilter } from './digest-presentation-filters.util';

/** Продаж в одном фильтре to_base_sales (ID и D_ID на каждую — 50 значений). */
const BASE_IDS_PER_FILTER = 25;
const DEAL_LIST_METHOD = 'crm.deal.list';
const SALE_PRES_LIST_KEY = 'salepres';

/** Выборки презентаций продаж (по 25 продаж); нет поля связи — нет выборок. */
export function salePresentationQueries(
    fields: DigestDealFields,
    sales: readonly KpiDigestSaleDto[],
): CursorListQuery[] {
    if (!fields.uf.toBaseSales) return [];
    const ids = [...new Map(sales.map(sale => [sale.dealId, sale])).keys()];
    return chunk(ids, BASE_IDS_PER_FILTER).flatMap(
        (part, index): CursorListQuery[] => {
            const filter = salePresentationsFilter(fields, part);
            return filter
                ? [
                      {
                          key: `${SALE_PRES_LIST_KEY}${index}`,
                          method: DEAL_LIST_METHOD,
                          filter,
                          select: digestDealSelect(fields),
                          cap: KPI_DIGEST_DEALS_CAP,
                      },
                  ]
                : [];
        },
    );
}

/**
 * Ответ выборок — в презентации продаж (по to_base_sales); сделки чужой
 * воронки (Битрикс молча игнорирует фильтр по неустановленному полю) и
 * без продажи дня — мимо.
 */
export function applySalePresentations(
    fields: DigestDealFields,
    sales: readonly KpiDigestSaleDto[],
    queries: readonly CursorListQuery[],
    lists: ReadonlyMap<string, CursorListResult>,
    date: IsoDate,
    /** Сдвиг UF-дат к поясу системных (как у презентаций дня). */
    ufShiftHours: number,
): void {
    const key = fields.uf.toBaseSales;
    if (!key) return;
    const byId = new Map(sales.map(sale => [sale.dealId, sale]));
    for (const query of queries) {
        for (const row of lists.get(query.key)?.rows ?? []) {
            const baseId = linkedDealId(row[key]);
            const sale = baseId ? byId.get(baseId) : undefined;
            if (!sale || dealText(row.CATEGORY_ID) !== fields.presCategoryId)
                continue;
            const item = mapPresentationDeal(row, fields, date, ufShiftHours);
            sale.presentations.push({
                dealId: item.dealId,
                title: item.title,
                assignedId: item.assignedId,
                stageName: item.stageName,
                doneDate: item.doneDate,
            });
        }
    }
}
