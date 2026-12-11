import { normalizeInnList } from '../lib/normalize.util';
import {
    DUPLICATE_ENTITY_TYPE_BY_ID,
    DuplicateEntityType,
    SEARCH_VIA,
} from '../type/duplicate.type';
import {
    BULK_VIA,
    BulkDuplicateEntityType,
    BulkDuplicateVia,
} from './bulk-duplicate.types';
import {
    BULK_LIST_PAGE,
    BULK_SHAPE,
    BulkCommand,
} from './bulk-search-plan.builder';
import { bulkValueKey } from './bulk-value.util';
import { parseImportOrigin } from './import-origin.const';

type BxRow = Record<string, unknown>;

/** «В такой-то сущности нашли такое-то значение таким-то способом». */
export interface BulkRawHit {
    entityType: BulkDuplicateEntityType;
    id: number;
    via: BulkDuplicateVia;
    /** Ключ значения ({@link bulkValueKey}) — по нему раскладка по компаниям. */
    valueKey: string;
    source: string;
}

/** Что известно о сущности из строк списков. */
export interface BulkEntityInfo {
    entityType: BulkDuplicateEntityType;
    id: number;
    title: string | null;
    assignedById: number | null;
    createdByImport?: string;
    /** Компания контакта (COMPANY_ID). */
    companyId: number | null;
}

export interface BulkParsedResponse {
    hits: BulkRawHit[];
    infos: BulkEntityInfo[];
    /** Ответ упёрся в страницу списка — часть строк могла не прийти. */
    overflow: boolean;
}

const BULK_TYPES: readonly BulkDuplicateEntityType[] = [
    DuplicateEntityType.COMPANY,
    DuplicateEntityType.CONTACT,
];

const isBulkType = (value: unknown): value is BulkDuplicateEntityType =>
    BULK_TYPES.includes(value as BulkDuplicateEntityType);

/** Ответ одной команды → попадания, сведения о сущностях, признак переполнения. */
export function parseBulkResponse(
    command: BulkCommand,
    raw: unknown,
): BulkParsedResponse {
    const { meta } = command;
    if (meta.shape === BULK_SHAPE.findByComm) {
        return {
            hits: parseFindByComm(command, raw),
            infos: [],
            overflow: false,
        };
    }

    const rows = rowsOf(raw);
    const overflow = rows.length >= BULK_LIST_PAGE;
    if (meta.shape === BULK_SHAPE.requisite) {
        return { hits: parseRequisites(command, rows), infos: [], overflow };
    }

    const entityType = meta.entityType;
    if (!entityType) return { hits: [], infos: [], overflow };
    const infos = rows
        .map(row => entityInfoOf(entityType, row))
        .filter((info): info is BulkEntityInfo => info !== null);

    if (meta.shape === BULK_SHAPE.entityById) {
        return { hits: [], infos, overflow: false };
    }
    const hits: BulkRawHit[] = [];
    const wanted = new Set(
        meta.values.map(value => bulkValueKey(meta.via ?? BULK_VIA.inn, value)),
    );
    for (const row of rows) {
        const info = infos.find(item => item.id === Number(row.ID));
        if (!info || !meta.via) continue;
        const keys =
            meta.shape === BULK_SHAPE.companyTitle
                ? [bulkValueKey(BULK_VIA.title, textOf(row.TITLE))]
                : innsOf(row[meta.source]);
        // Значение поля не разобралось (формат легаси-поля), а искали одно —
        // значит совпало именно оно: Битрикс отобрал строку по фильтру.
        const matched = keys.filter(key => wanted.has(key));
        const valueKeys =
            matched.length || wanted.size !== 1 ? matched : [...wanted];
        for (const valueKey of valueKeys) {
            hits.push({
                entityType,
                id: info.id,
                via: meta.via,
                valueKey,
                source: meta.source,
            });
        }
    }
    return { hits, infos, overflow };
}

function parseFindByComm(command: BulkCommand, raw: unknown): BulkRawHit[] {
    const { via, values, source } = command.meta;
    const [value] = values;
    // Пустой ответ findbycomm — массив `[]`, найденное — объект по типам.
    if (
        !via ||
        !value ||
        !raw ||
        typeof raw !== 'object' ||
        Array.isArray(raw)
    ) {
        return [];
    }
    const byType = raw as Record<string, unknown>;
    const valueKey = bulkValueKey(via, value);
    const hits: BulkRawHit[] = [];
    for (const entityType of BULK_TYPES) {
        const ids = byType[entityType];
        if (!Array.isArray(ids)) continue;
        for (const id of ids) {
            const numericId = Number(id);
            if (!Number.isInteger(numericId) || numericId <= 0) continue;
            hits.push({ entityType, id: numericId, via, valueKey, source });
        }
    }
    return hits;
}

function parseRequisites(command: BulkCommand, rows: BxRow[]): BulkRawHit[] {
    const wanted = new Set(command.meta.values);
    const hits: BulkRawHit[] = [];
    for (const row of rows) {
        const entityType =
            DUPLICATE_ENTITY_TYPE_BY_ID[Number(row.ENTITY_TYPE_ID)];
        const id = Number(row.ENTITY_ID);
        if (!isBulkType(entityType) || !Number.isInteger(id) || id <= 0) {
            continue;
        }
        for (const inn of innsOf(row[SEARCH_VIA.RQ_INN])) {
            if (!wanted.has(inn)) continue;
            hits.push({
                entityType,
                id,
                via: BULK_VIA.inn,
                valueKey: inn,
                source: SEARCH_VIA.RQ_INN,
            });
        }
    }
    return hits;
}

/** Строка списка → сведения о сущности. */
export function entityInfoOf(
    entityType: BulkDuplicateEntityType,
    row: BxRow,
): BulkEntityInfo | null {
    const id = Number(row.ID);
    if (!Number.isInteger(id) || id <= 0) return null;
    const title =
        entityType === DuplicateEntityType.CONTACT
            ? [row.LAST_NAME, row.NAME, row.SECOND_NAME]
                  .map(textOf)
                  .filter(Boolean)
                  .join(' ')
            : textOf(row.TITLE);
    const createdByImport = parseImportOrigin(row.ORIGINATOR_ID, row.ORIGIN_ID);
    return {
        entityType,
        id,
        title: title || null,
        assignedById: positiveOrNull(row.ASSIGNED_BY_ID),
        ...(createdByImport ? { createdByImport } : {}),
        companyId:
            entityType === DuplicateEntityType.CONTACT
                ? positiveOrNull(row.COMPANY_ID)
                : null,
    };
}

/** `crm.*.list` в батче — массив или `{items|result: []}`; терпим оба. */
export function rowsOf(raw: unknown): BxRow[] {
    if (Array.isArray(raw)) return raw as BxRow[];
    if (raw && typeof raw === 'object') {
        const container = raw as { items?: unknown; result?: unknown };
        if (Array.isArray(container.items)) return container.items as BxRow[];
        if (Array.isArray(container.result)) return container.result as BxRow[];
    }
    return [];
}

/** ИНН из значения поля: строка, число или множественное поле. */
function innsOf(raw: unknown): string[] {
    const parts = Array.isArray(raw) ? raw : [raw];
    return parts.flatMap(part => normalizeInnList(textOf(part)));
}

function textOf(raw: unknown): string {
    if (typeof raw === 'string') return raw.trim();
    if (typeof raw === 'number' || typeof raw === 'bigint') return String(raw);
    return '';
}

function positiveOrNull(raw: unknown): number | null {
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
}
