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
import {
    loadCursorLists,
    loadCursorListsWith,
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
    mapPresentationDeal,
    mapSaleDeal,
} from '../lib/digest-presentation.mapper';
import {
    presentationDayFilters,
    salesDayFilter,
} from '../lib/digest-presentation-filters.util';
import {
    modifiedAtOf,
    type DigestRefsCache,
} from '../lib/digest-refs-cache.util';
import {
    applySalePresentations,
    salePresentationQueries,
} from '../lib/digest-sale-presentations.util';
import type {
    DigestPresentationsPartition,
    DigestPresentationsStats,
} from '../types/digest-presentations.type';
import { DigestPresentationRefsLoader } from './digest-presentation-refs.loader';
import { DigestProductRowsLoader } from './digest-product-rows.loader';

const DEAL_LIST_METHOD = 'crm.deal.list';
const PRES_LIST_KEY = 'pres';
const SALES_LIST_KEY = 'sales';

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
 * Обращения к Битриксу (21.12, пачки объединены 23.12): списки — без
 * подсчёта total, курсором `>ID` (`loadCursorLists`), первые страницы всех
 * выборок и продаж — одной пачкой, дальше — только полные. Затем ОДНА
 * пачка: презентации продаж, основные сделки и названия
 * (`DigestPresentationRefsLoader`), товарные строки сделок из списков дня
 * (`DigestProductRowsLoader`: все возможные владельцы — чьи показывать,
 * решается после пачки; кэш по DATE_MODIFY читается только у закрытого
 * дня) — все они зависят только от первой пачки. Строки основных сделок не
 * из списков — после неё и только у настоящих владельцев (удалённая
 * основная — ACCESS_DENIED у строк). «Пересчитать» кэш справочников не
 * читает. Числа те же, что у прежнего пути (тест на эталоне). Замер —
 * `stats`: обращения к Битриксу и взятое из кэша.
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
        const sales = this.salesOf(lists, modifiedAt);
        if (!this.fields.baseCategoryId) {
            warnings.push(WARNINGS.NO_BASE_FUNNEL);
        }
        const stats = await this.fillDetails(
            pres.items,
            sales.sales,
            modifiedAt,
            date,
        );
        this.stats.requests = this.counter.requests;
        this.stats.cached = stats.cached;

        return {
            date,
            items: pres.items,
            sales: sales.sales,
            truncated: pres.truncated || sales.truncated,
            warnings,
            builtAt,
        };
    }

    /**
     * Одна пачка после списков: презентации продаж, основные сделки и
     * названия, товарные строки сделок из списков (всё зависит только от
     * списков). Затем — основные сделки (комплект и сумма), и только после
     * них — чьи товарные строки показывать, как раньше (строки основных не
     * из списков — дочиткой после пачки).
     */
    private async fillDetails(
        items: KpiDigestPresentationDto[],
        sales: KpiDigestSaleDto[],
        modifiedAt: Map<number, number>,
        date: IsoDate,
    ): Promise<{ cached: number }> {
        const { refs: cache, force = false, closedDay = false } = this.options;
        // «Пересчитать» кэш справочников не читает (запись остаётся).
        const refs = new DigestPresentationRefsLoader(
            this.fields,
            cache,
            !force,
        );
        // Товарные строки из кэша — только у закрытого дня: что DATE_MODIFY
        // сделки меняется при правке её товаров, на Битриксе не проверено.
        const rows = new DigestProductRowsLoader(
            this.api,
            cache,
            !force && closedDay,
        );
        const salePres = salePresentationQueries(this.fields, sales);
        const extra = [
            ...(await refs.prepare(items, sales, modifiedAt)),
            ...(await rows.prepare(items, sales, modifiedAt)),
        ];
        const batch = await loadCursorListsWith(
            this.api,
            salePres,
            extra,
            `${KPI_DIGEST_BATCH_CONTEXT}: презентации продаж, основные сделки, названия и товары ${date}`,
        );
        applySalePresentations(
            this.fields,
            sales,
            salePres,
            batch.lists,
            date,
            this.ufShiftHours,
        );
        await refs.apply(items, sales, batch.extra);
        await rows.finish(items, sales, batch.extra, modifiedAt);
        return { cached: refs.cached + rows.cached };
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

    /** Продажи дня (их презентации — общей пачкой, `fillDetails`). */
    private salesOf(
        lists: ReadonlyMap<string, CursorListResult>,
        modifiedAt: Map<number, number>,
    ): { sales: KpiDigestSaleDto[]; truncated: boolean } {
        const result = lists.get(SALES_LIST_KEY);
        if (!result) return { sales: [], truncated: false };
        remember(modifiedAt, result.rows);
        const sales = result.rows
            .filter(
                row => dealText(row.CATEGORY_ID) === this.fields.baseCategoryId,
            )
            .map(row => mapSaleDeal(row, this.fields))
            .filter(sale => sale.dealId > 0);
        return { sales, truncated: result.truncated };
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
