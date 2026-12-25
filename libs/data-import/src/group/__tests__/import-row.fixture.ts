import {
    IMPORT_COLUMN_KEYS,
    ImportColumnKey,
} from '../../columns/import-column.const';
import { normalizeImportRow } from '../../normalize/import-row.normalizer';
import { NormalizedImportRow } from '../import-draft.types';

let rowCounter = 1;

/** Нумерация строк заново: первая строка данных файла — вторая. */
export const resetRowCounter = (): void => {
    rowCounter = 1;
};

/** Строка файла по заполненным ячейкам — через настоящий разбор. */
export const row = (
    values: Partial<Record<ImportColumnKey, string>>,
): NormalizedImportRow => {
    rowCounter++;
    const all = Object.fromEntries(
        IMPORT_COLUMN_KEYS.map(key => [key, values[key] ?? '']),
    );
    return normalizeImportRow({
        rowNumber: rowCounter,
        values: all as Record<ImportColumnKey, string>,
    });
};
