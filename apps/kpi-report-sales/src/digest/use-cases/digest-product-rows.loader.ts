import { buildDigestProductRowsKey } from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_BATCH_CONTEXT,
    KPI_DIGEST_PRODUCT_ROWS_TTL_SECONDS,
} from '../constants/digest.const';
import type {
    KpiDigestPresentationDto,
    KpiDigestSaleDto,
} from '../dto/digest-presentations.dto';
import { runBatch, type BatchCommand } from '../lib/digest-batch.util';
import { dealText } from '../lib/digest-deal-fields.util';
import type { ListElementsApi } from '../lib/digest-page-loader';
import {
    readRefs,
    writeRefs,
    type DigestRefsCache,
} from '../lib/digest-refs-cache.util';

/** Не больше стольких сделок за день читаем товарные строки. */
const PRODUCT_ROWS_CAP = 200;

const PRODUCT_ROWS_METHOD = 'crm.item.productrow.list';
/** Тип владельца товарных строк — сделка. */
const DEAL_OWNER_TYPE = 'D';
/** Строк сделки обычно единицы: total не нужен (правило `start: -1`). */
const NO_TOTAL_START = -1;

const rowsKey = (dealId: number): string => `rows_${dealId}`;

/** Названия товаров ответа `crm.item.productrow.list`: без пустых и дублей. */
function productNamesOf(payload: unknown): string[] {
    const rows =
        (payload as { productRows?: { productName?: unknown }[] } | undefined)
            ?.productRows ?? [];
    return [
        ...new Set(
            rows.map(row => dealText(row.productName).trim()).filter(Boolean),
        ),
    ];
}

/**
 * Сделка, чьи товарные строки показываются у презентации или продажи:
 * свои — у презентации с суммой; у остальных — строки основной сделки;
 * у продажи с суммой — свои. Ключ — id презентации, у продаж — минус id.
 */
function ownersOf(
    items: readonly KpiDigestPresentationDto[],
    sales: readonly KpiDigestSaleDto[],
): Map<number, number> {
    const ownerOf = new Map<number, number>();
    for (const item of items) {
        const owner =
            item.complectSource === 'presentation' && item.sum > 0
                ? item.dealId
                : item.complectSource === 'base'
                  ? (item.baseDeal?.id ?? null)
                  : null;
        if (owner) ownerOf.set(item.dealId, owner);
    }
    for (const sale of sales) {
        if (sale.opportunity > 0) ownerOf.set(-sale.dealId, sale.dealId);
    }
    return ownerOf;
}

/**
 * Товарные строки презентаций и продаж дня — названия комплектов. Сделок не
 * больше 200 за день, команды — одной пачкой без подсчёта total. Кэш по
 * id сделки и её DATE_MODIFY (сделка изменилась — новый ключ, строки
 * перечитываются; живёт как закрытый день): листание прошлых дней читает
 * строки только изменённых сделок. Сегодняшний день и «Пересчитать» из
 * кэша не читают (только пишут) — см. `readCache`. Нет DATE_MODIFY — без
 * кэша. НЕ Injectable: api портала — параметр.
 */
export class DigestProductRowsLoader {
    /** Сделок, чьи строки взяты из кэша. */
    cached = 0;

    constructor(
        private readonly api: ListElementsApi,
        private readonly cache: DigestRefsCache | undefined,
        /**
         * Читать строки из кэша: только у закрытого дня и не «Пересчитать».
         * Сегодня — всегда из Битрикса: что DATE_MODIFY сделки меняется при
         * правке товаров, на Битриксе не проверено (запись остаётся).
         */
        private readonly readCache = true,
    ) {}

    async fill(
        items: KpiDigestPresentationDto[],
        sales: KpiDigestSaleDto[],
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<void> {
        const ownerOf = ownersOf(items, sales);
        const dealIds = [...new Set(ownerOf.values())].slice(
            0,
            PRODUCT_ROWS_CAP,
        );
        if (!dealIds.length) return;
        const names = await this.namesOf(dealIds, modifiedAt);
        const namesOf = (dealId: number): string[] => names.get(dealId) ?? [];

        for (const item of items) {
            const owner = ownerOf.get(item.dealId);
            if (!owner) continue;
            item.productNames = namesOf(owner);
            if (!item.complectName && item.productNames.length) {
                item.complectName = item.productNames[0];
            }
        }
        for (const sale of sales) {
            sale.productNames = namesOf(sale.dealId);
            if (!sale.complectName && sale.productNames.length) {
                sale.complectName = sale.productNames[0];
            }
        }
    }

    /** id сделки → названия товаров: из кэша, остальные — одной пачкой. */
    private async namesOf(
        dealIds: readonly number[],
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<Map<number, string[]>> {
        const keyOf = (dealId: number): string | null => {
            const at = modifiedAt.get(dealId);
            return at === undefined
                ? null
                : buildDigestProductRowsKey(dealId, at);
        };
        const keyed = dealIds.filter(dealId => keyOf(dealId) !== null);
        const hits = await readRefs<string[]>(
            this.readCache ? this.cache : undefined,
            keyed.map(dealId => keyOf(dealId) ?? ''),
        );
        const names = new Map<number, string[]>();
        keyed.forEach((dealId, index) => {
            const hit = hits[index];
            if (hit) names.set(dealId, hit);
        });
        this.cached = names.size;

        const missing = dealIds.filter(dealId => !names.has(dealId));
        const commands: BatchCommand[] = missing.map(dealId => ({
            key: rowsKey(dealId),
            method: PRODUCT_ROWS_METHOD,
            params: {
                filter: { '=ownerType': DEAL_OWNER_TYPE, '=ownerId': dealId },
                start: NO_TOTAL_START,
            },
        }));
        const result = await runBatch(
            this.api,
            commands,
            `${KPI_DIGEST_BATCH_CONTEXT}: товарные строки`,
        );
        const entries: { key: string; data: string[]; ttlSeconds: number }[] =
            [];
        for (const dealId of missing) {
            const fetched = productNamesOf(result[rowsKey(dealId)]);
            names.set(dealId, fetched);
            const key = keyOf(dealId);
            if (key) {
                entries.push({
                    key,
                    data: fetched,
                    ttlSeconds: KPI_DIGEST_PRODUCT_ROWS_TTL_SECONDS,
                });
            }
        }
        await writeRefs(this.cache, entries);
        return names;
    }
}
