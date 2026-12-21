import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_DIGEST_BATCH_CONTEXT,
    KPI_DIGEST_DEALS_CAP,
} from '../constants/digest.const';
import type {
    KpiDigestPresentationDto,
    KpiDigestSaleDto,
} from '../dto/digest-presentations.dto';
import { countingApi } from '../lib/digest-api-counter.util';
import { chunk } from '../lib/digest-batch.util';
import {
    loadCursorLists,
    type CursorListQuery,
    type CursorListResult,
} from '../lib/digest-cursor-lists.util';
import {
    dealText,
    digestDealSelect,
    type DigestDealFields,
} from '../lib/digest-deal-fields.util';
import type {
    ListElementRow,
    ListElementsApi,
} from '../lib/digest-page-loader';
import {
    detectUfSkewHours,
    linkedDealId,
    mapPresentationDeal,
    mapSaleDeal,
} from '../lib/digest-presentation.mapper';
import {
    presentationDayFilters,
    salePresentationsFilter,
    salesDayFilter,
} from '../lib/digest-presentation-filters.util';
import {
    modifiedAtOf,
    type DigestRefsCache,
} from '../lib/digest-refs-cache.util';
import type {
    DigestPresentationsPartition,
    DigestPresentationsStats,
} from '../types/digest-presentations.type';
import { DigestPresentationRefsLoader } from './digest-presentation-refs.loader';
import { DigestProductRowsLoader } from './digest-product-rows.loader';

/** Продаж в одном фильтре to_base_sales (ID и D_ID на каждую — 50 значений). */
const BASE_IDS_PER_FILTER = 25;
const DEAL_LIST_METHOD = 'crm.deal.list';
const PRES_LIST_KEY = 'pres';
const SALES_LIST_KEY = 'sales';
const SALE_PRES_LIST_KEY = 'salepres';

const WARNINGS = {
    NO_PRES_FUNNEL:
        'Воронка «ОП Презентации» не настроена на портале — презентации дня недоступны.',
    NO_BASE_FUNNEL:
        'Воронка «ОП Основная» не настроена — продажи дня недоступны.',
} as const;

/** Кэш справочников и режим сборки презентаций дня. */
export interface DigestPresentationsOptions {
    /** Кэш справочников (товарные строки, названия); нет — без кэша. */
    refs?: DigestRefsCache;
    /** «Пересчитать»: кэш справочников не читать (запись — всегда). */
    force?: boolean;
    /** День закрыт: товарные строки можно брать из кэша по DATE_MODIFY. */
    closedDay?: boolean;
}

/**
 * Презентации и продажи дня по всему порталу.
 *
 * Сделки «ОП Презентации» попадают в день по любой из дат (назначена,
 * проведена, создана, сменила стадию — до четырёх выборок,
 * `presentationDayFilters`), объединение по ID; комплект и сумма — с самой
 * сделки презентации, иначе с основной (to_base_sales). Продажи дня —
 * выигранные в день сделки «ОП Основная» и их презентации.
 *
 * Обращения к Битриксу (21.12): списки — без подсчёта total, курсором
 * `>ID` (`loadCursorLists`), первые страницы всех выборок и продаж — одной
 * пачкой, дальше — только полные; презентации продаж — их пачкой; основные
 * сделки и названия — одной пачкой (`DigestPresentationRefsLoader`),
 * товарные строки — пачкой с кэшем по DATE_MODIFY, читаемым только у
 * закрытого дня (`DigestProductRowsLoader`); «Пересчитать» кэш
 * справочников не читает. Числа те же, что у прежнего пути (тест на
 * эталоне). Замер — `stats`: обращения к Битриксу и взятое из кэша.
 * НЕ Injectable: держит bitrix-api домена (правило CLAUDE.md).
 */
export class DigestPresentationsLoader {
    private readonly api: ListElementsApi;
    private readonly counter: { requests: number };
    private ufShiftHours = 0;
    /** Замер последней сборки. */
    readonly stats: DigestPresentationsStats = { requests: 0, cached: 0 };

    constructor(
        api: ListElementsApi,
        private readonly fields: DigestDealFields,
        private readonly options: DigestPresentationsOptions = {},
    ) {
        const counted = countingApi(api);
        this.api = counted.api;
        this.counter = counted.counter;
    }

    async load(date: IsoDate): Promise<DigestPresentationsPartition> {
        const builtAt = new Date().toISOString();
        const warnings: string[] = [];
        if (!this.fields.presCategoryId) {
            warnings.push(WARNINGS.NO_PRES_FUNNEL);
        }
        const lists = await this.loadDayLists(date);
        const pres = this.presentationsOf(lists, date);
        const modifiedAt = new Map<number, number>();
        remember(modifiedAt, pres.rows);
        const sales = await this.salesOf(lists, date, modifiedAt);
        if (!this.fields.baseCategoryId) {
            warnings.push(WARNINGS.NO_BASE_FUNNEL);
        }

        const { refs: cache, force = false, closedDay = false } = this.options;
        // «Пересчитать» кэш справочников не читает (запись остаётся).
        const refs = new DigestPresentationRefsLoader(
            this.api,
            this.fields,
            cache,
            !force,
        );
        await refs.fill(pres.items, sales.sales, modifiedAt);
        // Товарные строки из кэша — только у закрытого дня: что DATE_MODIFY
        // сделки меняется при правке её товаров, на Битриксе не проверено.
        const rows = new DigestProductRowsLoader(
            this.api,
            cache,
            !force && closedDay,
        );
        await rows.fill(pres.items, sales.sales, modifiedAt);
        this.stats.requests = this.counter.requests;
        this.stats.cached = refs.cached + rows.cached;

        return {
            date,
            items: pres.items,
            sales: sales.sales,
            truncated: pres.truncated || sales.truncated,
            warnings,
            builtAt,
        };
    }

    /** Выборки презентаций дня и продажи дня — одной пачкой первых страниц. */
    private loadDayLists(
        date: IsoDate,
    ): Promise<Map<string, CursorListResult>> {
        const select = digestDealSelect(this.fields);
        const queries: CursorListQuery[] = presentationDayFilters(
            this.fields,
            date,
        ).map((filter, index) => ({
            key: `${PRES_LIST_KEY}${index}`,
            method: DEAL_LIST_METHOD,
            filter,
            select,
            cap: KPI_DIGEST_DEALS_CAP,
        }));
        const salesFilter = salesDayFilter(this.fields, date);
        if (salesFilter) {
            queries.push({
                key: SALES_LIST_KEY,
                method: DEAL_LIST_METHOD,
                filter: salesFilter,
                select,
                cap: KPI_DIGEST_DEALS_CAP,
            });
        }
        return loadCursorLists(
            this.api,
            queries,
            `${KPI_DIGEST_BATCH_CONTEXT}: презентации и продажи ${date}`,
        );
    }

    /** Презентации дня: объединение выборок по ID, отсев чужой воронки. */
    private presentationsOf(
        lists: ReadonlyMap<string, CursorListResult>,
        date: IsoDate,
    ): {
        items: KpiDigestPresentationDto[];
        rows: ListElementRow[];
        truncated: boolean;
    } {
        const rows = new Map<number, ListElementRow>();
        let truncated = false;
        for (const [key, result] of lists) {
            if (!key.startsWith(PRES_LIST_KEY)) continue;
            truncated = truncated || result.truncated;
            for (const row of result.rows) {
                // Битрикс молча игнорирует фильтр по неустановленному полю —
                // повторная проверка воронки отсекает чужие сделки.
                if (dealText(row.CATEGORY_ID) !== this.fields.presCategoryId)
                    continue;
                rows.set(Number(row.ID), row);
            }
        }
        // UF-даты пишутся стенным временем портала — выравниваем их к поясу
        // системных дат, записей KPI и звонков (одна шкала часов в дайджесте).
        this.ufShiftHours = -detectUfSkewHours([...rows.values()], this.fields);
        const items = [...rows.values()]
            .map(row =>
                mapPresentationDeal(row, this.fields, date, this.ufShiftHours),
            )
            .filter(item => item.dealId > 0 && item.dayStatus !== 'other');
        return { items, rows: [...rows.values()], truncated };
    }

    /** Продажи дня и их презентации (пачкой по 25 продаж на фильтр). */
    private async salesOf(
        lists: ReadonlyMap<string, CursorListResult>,
        date: IsoDate,
        modifiedAt: Map<number, number>,
    ): Promise<{ sales: KpiDigestSaleDto[]; truncated: boolean }> {
        const result = lists.get(SALES_LIST_KEY);
        if (!result) return { sales: [], truncated: false };
        remember(modifiedAt, result.rows);
        const sales = result.rows
            .filter(
                row => dealText(row.CATEGORY_ID) === this.fields.baseCategoryId,
            )
            .map(row => mapSaleDeal(row, this.fields))
            .filter(sale => sale.dealId > 0);
        await this.fillSalePresentations(sales, date);
        return { sales, truncated: result.truncated };
    }

    private async fillSalePresentations(
        sales: KpiDigestSaleDto[],
        date: IsoDate,
    ): Promise<void> {
        const key = this.fields.uf.toBaseSales;
        const byId = new Map(sales.map(sale => [sale.dealId, sale]));
        const queries = chunk([...byId.keys()], BASE_IDS_PER_FILTER).flatMap(
            (ids, index): CursorListQuery[] => {
                const filter = salePresentationsFilter(this.fields, ids);
                return filter
                    ? [
                          {
                              key: `${SALE_PRES_LIST_KEY}${index}`,
                              method: DEAL_LIST_METHOD,
                              filter,
                              select: digestDealSelect(this.fields),
                              cap: KPI_DIGEST_DEALS_CAP,
                          },
                      ]
                    : [];
            },
        );
        if (!queries.length || !key) return;
        const lists = await loadCursorLists(
            this.api,
            queries,
            `${KPI_DIGEST_BATCH_CONTEXT}: презентации продаж ${date}`,
        );
        for (const query of queries) {
            for (const row of lists.get(query.key)?.rows ?? []) {
                const baseId = linkedDealId(row[key]);
                const sale = baseId ? byId.get(baseId) : undefined;
                if (
                    !sale ||
                    dealText(row.CATEGORY_ID) !== this.fields.presCategoryId
                )
                    continue;
                const item = mapPresentationDeal(
                    row,
                    this.fields,
                    date,
                    this.ufShiftHours,
                );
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
}

/** DATE_MODIFY строк сделок — для кэша товарных строк. */
function remember(
    modifiedAt: Map<number, number>,
    rows: readonly ListElementRow[],
): void {
    for (const row of rows) {
        const at = modifiedAtOf(row.DATE_MODIFY);
        if (at !== null) modifiedAt.set(Number(row.ID), at);
    }
}
