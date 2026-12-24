/**
 * Фейковый Битрикс сделок для тестов презентаций дня: `crm.deal.list` по
 * виду фильтра (назначена / проведена / создана / сменила стадию, продажи,
 * презентации продаж, по ID), постранично по 50 по возрастанию ID — и через
 * `start` (с total), и курсором `>ID` + `start: -1` (без total); названия
 * компаний/контактов/лидов, товарные строки. Отвечает и одиночным вызовом,
 * и пачкой — чтобы старый и новый путь читали одни и те же «ответы».
 * Товарные строки несуществующей сделки (нет ни в списках, ни среди сделок
 * по ID, ни в товарных строках) — как у Битрикса: ошибка команды
 * ACCESS_DENIED (result_error, ключа в result нет), одиночный вызов падает.
 */
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';

export type FakeRow = Record<string, unknown>;

/** Вид выборки сделок по фильтру. */
export type FakeListKind =
    | 'plan'
    | 'done'
    | 'created'
    | 'moved'
    | 'sales'
    | 'salePres';

export interface FakeDealsData {
    lists: Partial<Record<FakeListKind, FakeRow[]>>;
    /** Сделки по ID (основные сделки презентаций). */
    deals?: FakeRow[];
    companies?: FakeRow[];
    contacts?: FakeRow[];
    leads?: FakeRow[];
    /** id сделки → товарные строки. */
    productRows?: Record<string, { productName: string }[]>;
}

const PAGE = 50;
const LINK_FIELD = 'UF_CRM_TO_BASE_SALES';

const idOf = (row: FakeRow): number => Number(row.ID);
const byId = (a: FakeRow, b: FakeRow): number => idOf(a) - idOf(b);

function kindOf(filter: Record<string, unknown>): FakeListKind {
    if ('STAGE_SEMANTIC_ID' in filter) return 'sales';
    if (LINK_FIELD in filter) return 'salePres';
    if ('>=UF_CRM_NEXT_PRES_PLAN_DATE' in filter) return 'plan';
    if ('>=UF_CRM_LAST_PRES_DONE_DATE' in filter) return 'done';
    if ('>=DATE_CREATE' in filter) return 'created';
    return 'moved';
}

interface Envelope {
    result?: unknown;
    total?: number;
    /** Ошибка команды (как result_error у пачки Битрикса). */
    error?: { error: string; error_description: string };
}

/** Ответ Битрикса на товарные строки несуществующей сделки. */
export const PRODUCT_ROWS_NO_OWNER_ERROR = {
    error: 'ACCESS_DENIED',
    error_description: 'Access denied.',
} as const;

/** Страница по `start` (с total) или курсором `>ID` + `start: -1`. */
function page(rows: FakeRow[], params: Record<string, unknown>): Envelope {
    const filter = (params.filter ?? {}) as Record<string, unknown>;
    const after = Number(filter['>ID'] ?? 0);
    const sorted = [...rows].sort(byId).filter(row => idOf(row) > after);
    const start = Number(params.start ?? 0);
    const offset = start >= 0 ? start : 0;
    return {
        result: sorted.slice(offset, offset + PAGE),
        ...(start >= 0 ? { total: sorted.length } : {}),
    };
}

const pickIds = (rows: FakeRow[] | undefined, ids: unknown): FakeRow[] => {
    const wanted = new Set((ids as unknown[]).map(Number));
    return (rows ?? []).filter(row => wanted.has(idOf(row)));
};

export class FakeDealsBitrix {
    /** Одиночные вызовы: метод и параметры. */
    readonly calls: [string, Record<string, unknown>][] = [];
    /** Пачки: ключи команд каждого вызова пачки. */
    readonly batches: string[][] = [];
    /** Все команды пачек: ключ, метод, параметры. */
    readonly commands: [string, string, Record<string, unknown>][] = [];
    private pending: [string, string, Record<string, unknown>][] = [];

    constructor(private readonly data: FakeDealsData) {}

    readonly api = {
        call: jest.fn((method: string, params: Record<string, unknown>) => {
            this.calls.push([method, params]);
            const envelope = this.serve(method, params);
            return envelope.error
                ? Promise.reject(new Error(envelope.error.error))
                : Promise.resolve(envelope);
        }),
        addCmdBatch: jest.fn(
            (key: string, method: string, params: Record<string, unknown>) => {
                this.pending.push([key, method, params]);
                this.commands.push([key, method, params]);
            },
        ),
        callBatchWithConcurrency: jest.fn(() => {
            const pending = this.pending.splice(0);
            this.batches.push(pending.map(([key]) => key));
            const result: Record<string, unknown> = {};
            const totals: Record<string, number> = {};
            const errors: Record<string, unknown> = {};
            for (const [key, method, params] of pending) {
                const envelope = this.serve(method, params);
                if (envelope.error) {
                    errors[key] = envelope.error;
                    continue;
                }
                result[key] = envelope.result;
                if (envelope.total !== undefined) totals[key] = envelope.total;
            }
            return Promise.resolve([
                {
                    result,
                    result_total: totals,
                    result_error: errors,
                    result_next: {},
                },
            ] as unknown as IBitrixBatchResponseResult[]);
        }),
    };

    /** Сколько HTTP-запросов ушло: одиночные + пачки (по 50 команд). */
    requests(): number {
        return (
            this.calls.length +
            this.batches.reduce(
                (sum, keys) => sum + Math.ceil(keys.length / PAGE),
                0,
            )
        );
    }

    private serve(method: string, params: Record<string, unknown>): Envelope {
        const filter = (params.filter ?? {}) as Record<string, unknown>;
        switch (method) {
            case 'crm.deal.list':
                return this.deals(filter, params);
            case 'crm.company.list':
                return { result: pickIds(this.data.companies, filter.ID) };
            case 'crm.contact.list':
                return { result: pickIds(this.data.contacts, filter.ID) };
            case 'crm.lead.list':
                return { result: pickIds(this.data.leads, filter.ID) };
            case 'crm.item.productrow.list':
                return this.productRows(Number(filter['=ownerId']));
            default:
                return { result: [] };
        }
    }

    /** Товарные строки сделки; сделки нет — ACCESS_DENIED, как у Битрикса. */
    private productRows(ownerId: number): Envelope {
        if (!this.dealExists(ownerId)) {
            return { error: { ...PRODUCT_ROWS_NO_OWNER_ERROR } };
        }
        return {
            result: {
                productRows: this.data.productRows?.[String(ownerId)] ?? [],
            },
        };
    }

    private dealExists(id: number): boolean {
        const rows = [
            ...Object.values(this.data.lists).flatMap(list => list ?? []),
            ...(this.data.deals ?? []),
        ];
        return (
            rows.some(row => idOf(row) === id) ||
            String(id) in (this.data.productRows ?? {})
        );
    }

    private deals(
        filter: Record<string, unknown>,
        params: Record<string, unknown>,
    ): Envelope {
        if (Array.isArray(filter.ID)) {
            return { result: pickIds(this.data.deals, filter.ID) };
        }
        const kind = kindOf(filter);
        let rows = this.data.lists[kind] ?? [];
        if (kind === 'salePres') {
            const links = new Set(
                (filter[LINK_FIELD] as unknown[]).map(String),
            );
            rows = rows.filter(row => links.has(String(row[LINK_FIELD])));
        }
        return page(rows, params);
    }
}

/** Сделка «ОП Презентации» дня 14.10.2026 (поля — как отдаёт Битрикс). */
export const presDeal = (id: number, overrides: FakeRow = {}): FakeRow => ({
    ID: String(id),
    TITLE: `Презентация ${id}`,
    CATEGORY_ID: '12',
    STAGE_ID: 'C12:WON',
    ASSIGNED_BY_ID: '2077',
    COMPANY_ID: '38947',
    CONTACT_ID: '0',
    LEAD_ID: '0',
    DATE_CREATE: '2026-10-12T09:00:00+03:00',
    DATE_MODIFY: '2026-10-14T11:05:00+03:00',
    MOVED_TIME: '2026-10-14T11:05:00+03:00',
    OPPORTUNITY: '0',
    UF_CRM_NEXT_PRES_PLAN_DATE: '2026-10-14T10:00:00+03:00',
    UF_CRM_LAST_PRES_PLAN_DATE: '2026-10-12T09:00:00+03:00',
    UF_CRM_LAST_PRES_DONE_DATE: '2026-10-14T11:05:00+03:00',
    UF_CRM_TO_BASE_SALES: '267683',
    ...overrides,
});

/** Кэш справочников в памяти (getMany/setMany кэша партиций). */
export function memoryRefsStore() {
    const store = new Map<string, unknown>();
    return {
        store,
        getMany: jest.fn(<T>(_domain: string, keys: readonly string[]) =>
            Promise.resolve(
                keys.map(key => (store.get(key) as T | undefined) ?? null),
            ),
        ),
        setMany: jest.fn(
            (
                _domain: string,
                entries: readonly { key: string; data: unknown }[],
            ) => {
                for (const entry of entries) store.set(entry.key, entry.data);
                return Promise.resolve();
            },
        ),
    };
}
