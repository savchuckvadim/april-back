import { buildDigestEntityTitleKey } from '../cache/digest-cache-key.util';
import { KPI_DIGEST_TITLE_TTL_SECONDS } from '../constants/digest.const';
import type {
    KpiDigestEntityRefDto,
    KpiDigestPresentationDto,
    KpiDigestSaleDto,
} from '../dto/digest-presentations.dto';
import { chunk, type BatchCommand } from '../lib/digest-batch.util';
import type { DigestDealFields } from '../lib/digest-deal-fields.util';
import type { ListElementRow } from '../lib/digest-page-loader';
import { firstScalar, scalarsOf } from '../lib/digest-record.mapper';
import {
    modifiedAtOf,
    readRefs,
    writeRefs,
    type DigestRefsCache,
} from '../lib/digest-refs-cache.util';

/** id в одном фильтре `ID: [...]` (страница Битрикса — 50). */
const IDS_PER_CALL = 50;
/** total не нужен: id известны, страница одна (правило `start: -1`). */
const NO_TOTAL_START = -1;
const DEAL_LIST_METHOD = 'crm.deal.list';

interface BaseDealInfo {
    title: string;
    opportunity: number;
    complectName: string | null;
}

/** Виды названий: компании, контакты, лиды. */
const TITLE_SPECS = [
    {
        kind: 'co',
        method: 'crm.company.list',
        select: ['ID', 'TITLE'],
        pick: (ref: KpiDigestRef) => ref.company,
    },
    {
        kind: 'c',
        method: 'crm.contact.list',
        select: ['ID', 'NAME', 'LAST_NAME'],
        pick: (ref: KpiDigestRef) => ref.contact,
    },
    {
        kind: 'l',
        method: 'crm.lead.list',
        select: ['ID', 'TITLE'],
        pick: (ref: KpiDigestRef) => ref.lead,
    },
] as const;

type KpiDigestRef = KpiDigestPresentationDto | KpiDigestSaleDto;
type TitleKind = (typeof TITLE_SPECS)[number]['kind'];

/** Команда пачки и что делать с её строками. */
interface RefCommand extends BatchCommand {
    take: (rows: ListElementRow[]) => void;
}

/** Название, прочитанное из Битрикса, — запись кэша справочников. */
interface TitleEntry {
    key: string;
    data: string;
    ttlSeconds: number;
}

const titleOf = (kind: TitleKind, row: ListElementRow): string =>
    kind === 'c'
        ? scalarsOf([row.NAME, row.LAST_NAME]).join(' ')
        : typeof row.TITLE === 'string'
          ? row.TITLE
          : '';

/**
 * Справочники презентаций и продаж дня: основные сделки презентаций
 * (название, сумма, комплект; DATE_MODIFY — для кэша товарных строк) и
 * названия компаний, контактов, лидов. Команды (`prepare`) уходят общей
 * пачкой с презентациями продаж и товарными строками, ответ — в `apply`.
 * Основные сделки не кэшируются: от них зависят суммы, а признак изменения
 * (DATE_MODIFY) без того же запроса не узнать. Названия — кэш на сутки (на
 * числа не влияют). НЕ Injectable: к Битриксу сам не ходит (пачку шлёт
 * загрузчик презентаций); живёт одну сборку.
 */
export class DigestPresentationRefsLoader {
    /** Названий, взятых из кэша. */
    cached = 0;
    /** Основные сделки: известные из продаж дня и прочитанные пачкой. */
    private readonly known = new Map<number, BaseDealInfo>();
    private readonly titles = new Map<TitleKind, Map<number, string>>(
        TITLE_SPECS.map(spec => [spec.kind, new Map()]),
    );
    /** Названия из Битрикса — в кэш на сутки после пачки. */
    private readonly fetchedTitles: TitleEntry[] = [];
    private commands: RefCommand[] = [];

    constructor(
        private readonly fields: DigestDealFields,
        private readonly cache: DigestRefsCache | undefined,
        /** Читать названия из кэша; «Пересчитать» — нет (запись остаётся). */
        private readonly readCache = true,
    ) {}

    /**
     * Команды пачки: недостающие основные сделки и названия (названия из
     * кэша — сразу). `modifiedAt` пополнится DATE_MODIFY основных сделок в
     * `apply`.
     */
    async prepare(
        items: readonly KpiDigestPresentationDto[],
        sales: readonly KpiDigestSaleDto[],
        modifiedAt: Map<number, number>,
    ): Promise<BatchCommand[]> {
        for (const sale of sales) {
            this.known.set(sale.dealId, {
                title: sale.title,
                opportunity: sale.opportunity,
                complectName: sale.complectName,
            });
        }
        this.commands = [
            ...this.baseCommands(items, this.known, modifiedAt),
            ...(await this.titleCommands(
                [...items, ...sales],
                this.titles,
                this.fetchedTitles,
            )),
        ];
        return this.commands;
    }

    /** Ответ пачки → основные сделки и названия; названия — в кэш. */
    async apply(
        items: KpiDigestPresentationDto[],
        sales: KpiDigestSaleDto[],
        result: Readonly<Record<string, unknown>>,
    ): Promise<void> {
        for (const command of this.commands) {
            const rows = result[command.key];
            if (Array.isArray(rows)) command.take(rows as ListElementRow[]);
        }
        await writeRefs(this.cache, this.fetchedTitles);
        applyBaseDeals(items, this.known);
        applyTitles([...items, ...sales], this.titles);
    }

    private baseCommands(
        items: readonly KpiDigestPresentationDto[],
        known: Map<number, BaseDealInfo>,
        modifiedAt: Map<number, number>,
    ): RefCommand[] {
        const missing = [
            ...new Set(
                items
                    .map(item => item.baseDeal?.id)
                    .filter((id): id is number => !!id && !known.has(id)),
            ),
        ];
        const complectKey = this.fields.uf.complectName;
        const select = [
            'ID',
            'TITLE',
            'OPPORTUNITY',
            'DATE_MODIFY',
            ...(complectKey ? [complectKey] : []),
        ];
        return chunk(missing, IDS_PER_CALL).map((ids, index) => ({
            key: `base_${index}`,
            method: DEAL_LIST_METHOD,
            params: { filter: { ID: ids }, select, start: NO_TOTAL_START },
            take: rows => {
                for (const row of rows) {
                    const id = Number(row.ID);
                    known.set(id, {
                        title: typeof row.TITLE === 'string' ? row.TITLE : '',
                        opportunity: Number(row.OPPORTUNITY) || 0,
                        complectName: complectKey
                            ? firstScalar(row[complectKey]) || null
                            : null,
                    });
                    const at = modifiedAtOf(row.DATE_MODIFY);
                    if (at !== null) modifiedAt.set(id, at);
                }
            },
        }));
    }

    /**
     * Названия: из кэша, недостающие — командами; прочитанные из Битрикса
     * копятся в `fetched` (в кэш на сутки после пачки).
     */
    private async titleCommands(
        refs: readonly KpiDigestRef[],
        titles: Map<TitleKind, Map<number, string>>,
        fetched: TitleEntry[],
    ): Promise<RefCommand[]> {
        const commands: RefCommand[] = [];
        for (const spec of TITLE_SPECS) {
            const known = titles.get(spec.kind) ?? new Map<number, string>();
            const ids = idsOf(refs, spec.pick);
            const hits = await readRefs<string>(
                this.readCache ? this.cache : undefined,
                ids.map(id => buildDigestEntityTitleKey(spec.kind, id)),
            );
            ids.forEach((id, index) => {
                const hit = hits[index];
                if (hit !== null) known.set(id, hit);
            });
            this.cached += ids.filter(id => known.has(id)).length;
            const missing = ids.filter(id => !known.has(id));
            for (const [index, part] of chunk(
                missing,
                IDS_PER_CALL,
            ).entries()) {
                commands.push({
                    key: `${spec.kind}_${index}`,
                    method: spec.method,
                    params: {
                        filter: { ID: part },
                        select: [...spec.select],
                        start: NO_TOTAL_START,
                    },
                    take: rows => {
                        for (const row of rows) {
                            const id = Number(row.ID);
                            const title = titleOf(spec.kind, row);
                            known.set(id, title);
                            fetched.push({
                                key: buildDigestEntityTitleKey(spec.kind, id),
                                data: title,
                                ttlSeconds: KPI_DIGEST_TITLE_TTL_SECONDS,
                            });
                        }
                    },
                });
            }
        }
        return commands;
    }
}

function idsOf(
    refs: readonly KpiDigestRef[],
    pick: (ref: KpiDigestRef) => KpiDigestEntityRefDto | null,
): number[] {
    return [
        ...new Set(
            refs
                .map(pick)
                .filter((ref): ref is KpiDigestEntityRefDto => !!ref)
                .map(ref => ref.id),
        ),
    ];
}

/** Основная сделка презентации: название; комплект и сумма — если своих нет. */
function applyBaseDeals(
    items: KpiDigestPresentationDto[],
    known: ReadonlyMap<number, BaseDealInfo>,
): void {
    for (const item of items) {
        const base = item.baseDeal ? known.get(item.baseDeal.id) : undefined;
        if (!item.baseDeal || !base) continue;
        item.baseDeal.title = base.title;
        if (!item.complectName && base.complectName) {
            item.complectName = base.complectName;
            item.complectSource = 'base';
        }
        if (item.sum <= 0 && base.opportunity > 0) {
            item.sum = base.opportunity;
            item.complectSource = item.complectSource ?? 'base';
        }
    }
}

/** Названия ссылок; нет названия — `#id`, как раньше. */
function applyTitles(
    refs: readonly KpiDigestRef[],
    titles: ReadonlyMap<TitleKind, ReadonlyMap<number, string>>,
): void {
    for (const ref of refs) {
        for (const spec of TITLE_SPECS) {
            const target = spec.pick(ref);
            if (target) {
                target.title =
                    titles.get(spec.kind)?.get(target.id) || `#${target.id}`;
            }
        }
    }
}
