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
import type { ListElementsApi } from '../lib/digest-page-loader';
import {
    applyProductNames,
    productNamesOf,
    productRowCandidatesOf,
    productRowOwnersOf,
} from '../lib/digest-product-owners.util';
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

const rowsCommand = (dealId: number): BatchCommand => ({
    key: rowsKey(dealId),
    method: PRODUCT_ROWS_METHOD,
    params: {
        filter: { '=ownerType': DEAL_OWNER_TYPE, '=ownerId': dealId },
        start: NO_TOTAL_START,
    },
});

/**
 * Товарные строки презентаций и продаж дня — названия комплектов. Сделок не
 * больше 200 за день, команды — без подсчёта total. Строки сделок из списков
 * дня (свои, продажи) идут в общую пачку с основными сделками (`prepare` до
 * пачки — все возможные владельцы, `finish` после — чьи строки показывать,
 * как раньше). Основные сделки не из списков — после пачки и только у
 * настоящих владельцев: есть ли они, видно только из неё (на удалённую или
 * слитую `crm.item.productrow.list` отвечает ACCESS_DENIED — strict-пачка
 * упала бы целиком, а прежний путь её строк не просил). Возможных владельцев
 * больше потолка — строки отдельной пачкой после неё по настоящим (числа и
 * потолок те же). Кэш по id сделки и её DATE_MODIFY (сделка изменилась —
 * новый ключ; живёт как закрытый день): листание прошлых дней читает строки
 * только изменённых сделок. Сегодняшний день и «Пересчитать» из кэша не
 * читают (только пишут) — см. `readCache`. Нет DATE_MODIFY — без кэша.
 * НЕ Injectable: api портала — параметр; живёт одну сборку.
 */
export class DigestProductRowsLoader {
    /** Сделок, чьи строки взяты из кэша. */
    cached = 0;
    /** Возможных владельцев больше потолка — строки после пачки. */
    private overflow = false;
    /** Строки, уже взятые из кэша до пачки. */
    private readonly hits = new Map<number, string[]>();
    /** Строки в общей пачке. */
    private early: number[] = [];
    /**
     * После пачки, только у настоящих владельцев: основные сделки не из
     * списков (есть ли они, видно только из пачки) и, при чтении кэша,
     * сделки без DATE_MODIFY до пачки (ключ кэша узнаем только из неё).
     */
    private late: number[] = [];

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

    /** Команды строк в общую пачку: возможные владельцы из списков дня. */
    async prepare(
        items: readonly KpiDigestPresentationDto[],
        sales: readonly KpiDigestSaleDto[],
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<BatchCommand[]> {
        const { listed, unlisted } = productRowCandidatesOf(items, sales);
        if (listed.length + unlisted.length > PRODUCT_ROWS_CAP) {
            this.overflow = true;
            return [];
        }
        this.late = [...unlisted];
        if (this.readCache && this.cache) {
            this.late.push(...listed.filter(id => !modifiedAt.has(id)));
            const cached = await this.readCached(listed, modifiedAt);
            for (const [id, names] of cached) this.hits.set(id, names);
        }
        const late = new Set(this.late);
        this.early = listed.filter(id => !this.hits.has(id) && !late.has(id));
        return this.early.map(rowsCommand);
    }

    /**
     * Ответ пачки (основные сделки уже применены): чьи строки показывать —
     * как раньше; поздние — только у настоящих владельцев: из кэша, промахи
     * — одной пачкой; прочитанное — в кэш.
     */
    async finish(
        items: KpiDigestPresentationDto[],
        sales: KpiDigestSaleDto[],
        result: Readonly<Record<string, unknown>>,
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<void> {
        const ownerOf = productRowOwnersOf(items, sales);
        if (this.overflow) {
            const dealIds = [...new Set(ownerOf.values())].slice(
                0,
                PRODUCT_ROWS_CAP,
            );
            const names = await this.namesOf(dealIds, modifiedAt);
            applyProductNames(items, sales, ownerOf, names);
            return;
        }
        const owners = new Set(ownerOf.values());
        const fetched = new Map(
            this.early.map(id => [id, productNamesOf(result[rowsKey(id)])]),
        );
        await this.write(fetched, modifiedAt);
        const late = await this.namesOf(
            this.late.filter(id => owners.has(id)),
            modifiedAt,
        );
        const names = new Map<number, string[]>();
        for (const id of owners) {
            const value = this.hits.get(id) ?? fetched.get(id) ?? late.get(id);
            if (value) names.set(id, value);
        }
        this.cached += [...owners].filter(id => this.hits.has(id)).length;
        applyProductNames(items, sales, ownerOf, names);
    }

    /** id сделки → названия товаров: из кэша, остальные — одной пачкой. */
    private async namesOf(
        dealIds: readonly number[],
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<Map<number, string[]>> {
        const names = await this.readCached(dealIds, modifiedAt);
        this.cached += names.size;
        const missing = dealIds.filter(dealId => !names.has(dealId));
        const result = await runBatch(
            this.api,
            missing.map(rowsCommand),
            `${KPI_DIGEST_BATCH_CONTEXT}: товарные строки`,
        );
        const fetched = new Map(
            missing.map(id => [id, productNamesOf(result[rowsKey(id)])]),
        );
        await this.write(fetched, modifiedAt);
        for (const [id, value] of fetched) names.set(id, value);
        return names;
    }

    /** Строки из кэша по id и DATE_MODIFY (не читаем или нет даты — промах). */
    private async readCached(
        dealIds: readonly number[],
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<Map<number, string[]>> {
        const names = new Map<number, string[]>();
        if (!this.readCache) return names;
        const keyed = dealIds.filter(id => modifiedAt.has(id));
        const hits = await readRefs<string[]>(
            this.cache,
            keyed.map(id => keyOf(id, modifiedAt) ?? ''),
        );
        keyed.forEach((id, index) => {
            const hit = hits[index];
            if (hit) names.set(id, hit);
        });
        return names;
    }

    /** Прочитанные из Битрикса строки — в кэш (у кого есть DATE_MODIFY). */
    private async write(
        fetched: ReadonlyMap<number, string[]>,
        modifiedAt: ReadonlyMap<number, number>,
    ): Promise<void> {
        const entries: { key: string; data: string[]; ttlSeconds: number }[] =
            [];
        for (const [id, data] of fetched) {
            const key = keyOf(id, modifiedAt);
            if (key) {
                entries.push({
                    key,
                    data,
                    ttlSeconds: KPI_DIGEST_PRODUCT_ROWS_TTL_SECONDS,
                });
            }
        }
        await writeRefs(this.cache, entries);
    }
}

/** Ключ кэша строк сделки; нет DATE_MODIFY — null (без кэша). */
function keyOf(
    dealId: number,
    modifiedAt: ReadonlyMap<number, number>,
): string | null {
    const at = modifiedAt.get(dealId);
    return at === undefined ? null : buildDigestProductRowsKey(dealId, at);
}
