import { ImportCompanyDraft } from '../group/import-draft.types';
import {
    isEmptyBitrixValue,
    stringList,
    toEmailMultiField,
    toPhoneMultiField,
} from './import-bitrix-values.util';
import {
    ImportExistingCompany,
    ImportWriteFieldMap,
} from './import-write.types';

/**
 * Что дописать в компанию портала: только пустые поля, с двумя
 * исключениями. Сумма — перезаписывается итогом загрузки (решение владельца
 * 24.12.2026: свежая выгрузка точнее того, что стояло); нет суммы в файле —
 * её нет и в `values`, прежняя остаётся. «ИНН все связанные» —
 * объединением (правило libs/portal-lib/pbx/inn: пул — варианты, их не
 * теряем). Заполненный комментарий не трогаем.
 */
export function mergeCompanyUpdate(
    company: ImportCompanyDraft,
    values: Record<string, unknown>,
    existing: ImportExistingCompany,
    map: ImportWriteFieldMap,
): Record<string, unknown> {
    const update: Record<string, unknown> = {};
    const poolName = map.fields.innPool?.fieldName;
    const amountName = map.fields.amount?.fieldName;
    for (const [name, value] of Object.entries(values)) {
        const current = existing.values[name];
        if (name === poolName) {
            const pool = stringList(current);
            const next = [...new Set([...pool, ...stringList(value)])];
            if (next.length > pool.length) update[name] = next;
            continue;
        }
        if (name === amountName || isEmptyBitrixValue(current))
            update[name] = value;
    }
    if (company.phones.length && isEmptyBitrixValue(existing.values.PHONE)) {
        update.PHONE = toPhoneMultiField(company.phones);
    }
    if (company.emails.length && isEmptyBitrixValue(existing.values.EMAIL)) {
        update.EMAIL = toEmailMultiField(company.emails);
    }
    if (company.comment && isEmptyBitrixValue(existing.values.COMMENTS)) {
        update.COMMENTS = company.comment;
    }
    return update;
}
