import {
    CompanyGroupResult,
    groupImportRows,
} from './group/company-group.builder';
import { NormalizedImportRow } from './group/import-draft.types';
import { normalizeImportRow } from './normalize/import-row.normalizer';
import {
    ParseImportFileInput,
    ParsedImportFile,
    parseImportFile,
} from './parse/import-file.parser';
import { ImportRowIssue } from './shared/issue.types';

/** Полный разбор файла: строки, нормализация, склейка. Без Битрикса. */
export interface ImportAnalysis {
    file: ParsedImportFile;
    rows: NormalizedImportRow[];
    companies: CompanyGroupResult['companies'];
    /** Замечания строк и склейки, по номеру строки. */
    issues: ImportRowIssue[];
}

/**
 * Файл → компании и контакты. Общая точка для предпросмотра (этап 1),
 * проверки дублей (этап 2) и очереди записи (этап 3).
 */
export async function analyzeImportFile(
    input: ParseImportFileInput,
): Promise<ImportAnalysis> {
    const file = await parseImportFile(input);
    const rows = file.rows.map(normalizeImportRow);
    const grouped = groupImportRows(rows);
    const issues = [...rows.flatMap(row => row.issues), ...grouped.issues].sort(
        (a, b) => a.rowNumber - b.rowNumber,
    );
    return { file, rows, companies: grouped.companies, issues };
}
