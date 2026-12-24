import { ImportContactDraft } from '../group/import-draft.types';
import { IMPORT_FIELD_TARGET } from './import-field-target.const';
import {
    competitorItemIdsOf,
    competitorKitValue,
    competitorRawValue,
    createFieldValues,
    moneyFieldValue,
} from './import-field-values.util';
import { ImportWriteFieldMap } from './import-write.types';

/**
 * Контакт загрузки → значения его UF-полей: сумма и конкурент СВОЕЙ строки
 * файла. У разборов, загруженных до 24.12.2026, этих данных нет — результат
 * пустой. Замечаний не возвращает: конкуренты контакта — часть конкурентов
 * компании, о пропавшем варианте списка скажет она.
 */
export function buildContactFieldValues(
    contact: ImportContactDraft,
    map: ImportWriteFieldMap,
): Record<string, unknown> {
    const { values, put } = createFieldValues(map);
    if (contact.amount !== null && contact.amount !== undefined) {
        put(
            IMPORT_FIELD_TARGET.contactAmount,
            moneyFieldValue(contact.amount, contact.currency),
        );
    }
    const competitors = contact.competitors ?? [];
    put(
        IMPORT_FIELD_TARGET.contactCompetitorRaw,
        competitorRawValue(competitors),
    );
    put(
        IMPORT_FIELD_TARGET.contactCompetitorKit,
        competitorKitValue(competitors),
    );
    put(
        IMPORT_FIELD_TARGET.contactCompetitors,
        competitorItemIdsOf(competitors, map.contactCompetitorItemIds).ids,
    );
    return values;
}
