import {
    IMPORT_FIELD_TARGETS,
    ImportFieldMapOverride,
    ImportFieldTarget,
    parseImportFieldMapSetting,
} from '../write/import-field-target.const';

/**
 * Переопределения → значение настройки `data_import_field_map`: колонки в
 * порядке реестра, пустая карта — пустая строка («не задано»).
 */
export function serializeImportFieldMap(
    override: ImportFieldMapOverride,
): string {
    const ordered: ImportFieldMapOverride = {};
    for (const target of IMPORT_FIELD_TARGETS) {
        const name = override[target];
        if (name) ordered[target] = name;
    }
    return Object.keys(ordered).length ? JSON.stringify(ordered) : '';
}

/**
 * Новое значение настройки после правки одной колонки: UF-имя — сопоставить,
 * null — убрать сопоставление (действует наше поле). Битые записи старого
 * значения (не JSON, чужие ключи, не UF-имена) импорт и так пропускает —
 * при сохранении они отбрасываются.
 */
export function editImportFieldMapSetting(
    raw: string | null | undefined,
    target: ImportFieldTarget,
    fieldName: string | null,
): string {
    const { override } = parseImportFieldMapSetting(raw);
    const next: ImportFieldMapOverride = { ...override };
    if (fieldName) next[target] = fieldName.trim().toUpperCase();
    else delete next[target];
    return serializeImportFieldMap(next);
}
