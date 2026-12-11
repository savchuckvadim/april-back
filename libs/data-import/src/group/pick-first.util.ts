import { ImportRowIssue } from '../shared/issue.types';
import { lowerYo } from '../shared/text.util';
import { NormalizedImportRow } from './import-draft.types';

/** Поля строки со скалярным значением — их у компании берём из первой строки. */
export type ScalarRowKey = {
    [K in keyof NormalizedImportRow]: NormalizedImportRow[K] extends
        | string
        | number
        | null
        ? K
        : never;
}[keyof NormalizedImportRow];

/**
 * Первое непустое значение поля среди строк компании. Если в других
 * строках оно другое — предупреждение к этой строке: значение не загрузим.
 */
export function pickFirst<K extends ScalarRowKey>(
    rows: readonly NormalizedImportRow[],
    key: K,
    label: string,
    issues: ImportRowIssue[],
): NormalizedImportRow[K] | null {
    const filled = rows.filter(row => row[key] !== null && row[key] !== '');
    if (!filled.length) return null;
    const first = filled[0];
    const sameAsFirst = (row: NormalizedImportRow) =>
        lowerYo(String(row[key])) === lowerYo(String(first[key]));
    for (const row of filled.slice(1)) {
        if (sameAsFirst(row)) continue;
        issues.push({
            rowNumber: row.rowNumber,
            level: 'warning',
            message: `${label} «${String(row[key])}» отличается от «${String(first[key])}» из строки ${first.rowNumber} той же компании — оставим «${String(first[key])}».`,
        });
    }
    return first[key];
}
