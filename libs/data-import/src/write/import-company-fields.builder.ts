import { PBX_CONCURENT_BRAND_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import { ImportCompanyDraft } from '../group/import-draft.types';
import { uniqueStrings } from '../shared/text.util';
import {
    IMPORT_FIELD_TARGET,
    ImportFieldTarget,
} from './import-field-target.const';
import { ImportWriteFieldMap } from './import-write.types';

/** Значения UF-полей компании и замечания к ним. */
export interface ImportCompanyFieldValues {
    values: Record<string, unknown>;
    warnings: string[];
}

/** Разделитель нескольких значений в одной строке (комплекты, тексты). */
const JOIN = '; ';

/** Ключ варианта списка: регистр и лишние пробелы не важны. */
export const listItemKey = (value: string): string =>
    value.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

/**
 * Компания загрузки → значения полей портала по карте. Поле, которого нет
 * в карте (не установлено, не сопоставлено), просто не пишется — об этом
 * сказано в preflight один раз на загрузку, а не на каждую компанию.
 */
export function buildCompanyFieldValues(
    company: ImportCompanyDraft,
    map: ImportWriteFieldMap,
): ImportCompanyFieldValues {
    const values: Record<string, unknown> = {};
    const warnings: string[] = [];
    const put = (target: ImportFieldTarget, value: unknown): void => {
        const field = map.fields[target];
        if (!field || value === null || value === undefined || value === '')
            return;
        if (Array.isArray(value) && !value.length) return;
        values[field.fieldName] = value;
    };

    put(IMPORT_FIELD_TARGET.region, company.region);
    put(IMPORT_FIELD_TARGET.segment, company.segment);
    put(IMPORT_FIELD_TARGET.source, company.source);
    put(IMPORT_FIELD_TARGET.listName, company.listName);
    if (company.listName && map.fields.listNameList) {
        const id = map.listNameItemIds[listItemKey(company.listName)];
        if (id) put(IMPORT_FIELD_TARGET.listNameList, id);
        else
            warnings.push(
                `«${company.listName}» нет в списке «Название списка» — записано только строкой.`,
            );
    }
    if (company.amount !== null) {
        put(
            IMPORT_FIELD_TARGET.amount,
            `${company.amount}|${company.currency}`,
        );
    }
    if (company.inn) {
        put(IMPORT_FIELD_TARGET.inn, company.inn);
        put(IMPORT_FIELD_TARGET.innPool, [company.inn]);
    }

    const competitors = company.competitors;
    put(
        IMPORT_FIELD_TARGET.competitorRaw,
        uniqueStrings(competitors.map(c => c.raw)).join(JOIN),
    );
    put(
        IMPORT_FIELD_TARGET.competitorKit,
        uniqueStrings(competitors.flatMap(c => (c.kit ? [c.kit] : []))).join(
            JOIN,
        ),
    );
    if (competitors.length && map.fields.competitors) {
        const ids = competitorIds(company, map, warnings);
        put(IMPORT_FIELD_TARGET.competitors, ids);
    }
    return { values, warnings };
}

/** Бренды → ID вариантов портала; нет варианта — «Другое». */
function competitorIds(
    company: ImportCompanyDraft,
    map: ImportWriteFieldMap,
    warnings: string[],
): number[] {
    const other = map.competitorItemIds[PBX_CONCURENT_BRAND_CODES.other];
    const ids: number[] = [];
    for (const match of company.competitors) {
        const id = map.competitorItemIds[match.brand] ?? other;
        if (!id) {
            warnings.push(
                `Конкурент «${match.raw}»: на портале нет варианта ни для бренда, ни «Другое» — в «Конкуренты» не записан.`,
            );
            continue;
        }
        if (!ids.includes(id)) ids.push(id);
    }
    return ids;
}
