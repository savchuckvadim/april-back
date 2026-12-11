import { DuplicateEntityType } from '../type/duplicate.type';
import {
    BULK_DUPLICATE_VIAS,
    BulkDuplicateEntityRef,
    BulkDuplicateEntityType,
    BulkDuplicateKeyResult,
    BulkDuplicateMatch,
    BulkDuplicateQuery,
    BulkDuplicateVia,
} from './bulk-duplicate.types';
import { BulkEntityInfo, BulkRawHit } from './bulk-response.parser';
import { bulkValueKey, valuesOf } from './bulk-value.util';

export const bulkEntityKey = (
    entityType: BulkDuplicateEntityType,
    id: number,
): string => `${entityType}:${id}`;

/** Сведения по сущностям: ключ `${entityType}:${id}`. */
export type BulkEntityInfoMap = ReadonlyMap<string, BulkEntityInfo>;

/**
 * Попадания → совпадения по каждой компании импорта.
 *
 * Значение могло прийти от нескольких компаний (один телефон у двух строк) —
 * совпадение получают все. Повтор одной и той же сущности по одному и тому
 * же значению и признаку (нашлась и по реквизиту, и по полю ИНН) схлопывается.
 */
export function aggregateBulkMatches(
    queries: readonly BulkDuplicateQuery[],
    hits: readonly BulkRawHit[],
    infos: BulkEntityInfoMap,
): BulkDuplicateKeyResult[] {
    const hitsByValue = new Map<string, BulkRawHit[]>();
    for (const hit of hits) {
        const key = `${hit.via}|${hit.valueKey}`;
        const list = hitsByValue.get(key) ?? [];
        list.push(hit);
        hitsByValue.set(key, list);
    }

    return queries.map(query => {
        const matches: BulkDuplicateMatch[] = [];
        const seen = new Set<string>();
        for (const via of BULK_DUPLICATE_VIAS) {
            for (const value of valuesOf(query, via)) {
                const valueKey = bulkValueKey(via, value);
                for (const hit of hitsByValue.get(`${via}|${valueKey}`) ?? []) {
                    const dedupe = `${bulkEntityKey(hit.entityType, hit.id)}|${via}|${valueKey}`;
                    if (seen.has(dedupe)) continue;
                    seen.add(dedupe);
                    matches.push(toMatch(hit, via, value.trim(), infos));
                }
            }
        }
        return { key: query.key, matches };
    });
}

function toMatch(
    hit: BulkRawHit,
    via: BulkDuplicateVia,
    value: string,
    infos: BulkEntityInfoMap,
): BulkDuplicateMatch {
    const match: BulkDuplicateMatch = {
        ...entityRef(hit.entityType, hit.id, infos),
        via,
        value,
        source: hit.source,
    };
    if (hit.entityType === DuplicateEntityType.CONTACT) {
        const companyId = infos.get(
            bulkEntityKey(hit.entityType, hit.id),
        )?.companyId;
        match.companies = companyId
            ? [entityRef(DuplicateEntityType.COMPANY, companyId, infos)]
            : [];
    }
    return match;
}

function entityRef(
    entityType: BulkDuplicateEntityType,
    id: number,
    infos: BulkEntityInfoMap,
): BulkDuplicateEntityRef {
    const info = infos.get(bulkEntityKey(entityType, id));
    return {
        entityType,
        id,
        title: info?.title ?? null,
        assignedById: info?.assignedById ?? null,
        ...(info?.createdByImport
            ? { createdByImport: info.createdByImport }
            : {}),
    };
}

/** Сущности попаданий и компании контактов, о которых ещё ничего не известно. */
export function missingEntityIds(
    refs: ReadonlyArray<{ entityType: BulkDuplicateEntityType; id: number }>,
    infos: BulkEntityInfoMap,
): Map<BulkDuplicateEntityType, number[]> {
    const missing = new Map<BulkDuplicateEntityType, Set<number>>();
    for (const { entityType, id } of refs) {
        if (infos.has(bulkEntityKey(entityType, id))) continue;
        const ids = missing.get(entityType) ?? new Set<number>();
        ids.add(id);
        missing.set(entityType, ids);
    }
    return new Map([...missing].map(([type, ids]) => [type, [...ids]]));
}
