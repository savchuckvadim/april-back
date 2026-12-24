import { ImportCompanyDraft } from '../group/import-draft.types';
import { IMPORT_FIELD_TARGET } from './import-field-target.const';
import {
    competitorItemIdsOf,
    competitorKitValue,
    competitorRawValue,
    createFieldValues,
    moneyFieldValue,
} from './import-field-values.util';
import { ImportWriteFieldMap } from './import-write.types';

/** Значения UF-полей компании и замечания к ним. */
export interface ImportCompanyFieldValues {
    values: Record<string, unknown>;
    warnings: string[];
}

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
    const { values, put } = createFieldValues(map);
    const warnings: string[] = [];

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
            moneyFieldValue(company.amount, company.currency),
        );
    }
    if (company.inn) {
        put(IMPORT_FIELD_TARGET.inn, company.inn);
        put(IMPORT_FIELD_TARGET.innPool, [company.inn]);
    }

    const competitors = company.competitors;
    put(IMPORT_FIELD_TARGET.competitorRaw, competitorRawValue(competitors));
    put(IMPORT_FIELD_TARGET.competitorKit, competitorKitValue(competitors));
    if (competitors.length && map.fields.competitors) {
        const { ids, unmatched } = competitorItemIdsOf(
            competitors,
            map.competitorItemIds,
        );
        warnings.push(
            ...unmatched.map(
                raw =>
                    `Конкурент «${raw}»: на портале нет варианта ни для бренда, ни «Другое» — в «Конкуренты» не записан.`,
            ),
        );
        put(IMPORT_FIELD_TARGET.competitors, ids);
    }
    return { values, warnings };
}
