import { getImportColumn } from '../columns/import-column.const';
import { competitorBrandTitle } from '../competitor/competitor-brand.util';
import { NormalizedImportRow } from '../group/import-draft.types';
import { ImportAnalysis } from '../import-analysis';
import {
    ImportPreview,
    ImportPreviewBrandCount,
    ImportPreviewCompetitors,
    ImportPreviewRawCount,
    ImportPreviewRequisites,
} from './import-preview.types';

/** Сколько компаний показывать в предпросмотре по умолчанию. */
export const DEFAULT_PREVIEW_COMPANIES = 50;

/** Сводка разбора файла для человека: числа, колонки, конкуренты, замечания. */
export function buildImportPreview(
    analysis: ImportAnalysis,
    companiesLimit: number = DEFAULT_PREVIEW_COMPANIES,
): ImportPreview {
    const { file, rows, companies, issues } = analysis;
    const rowsWith = (level: 'error' | 'warning') =>
        new Set(issues.filter(i => i.level === level).map(i => i.rowNumber))
            .size;

    return {
        format: file.format,
        totals: {
            rows: rows.length,
            skippedRows: rows.filter(row => !row.title).length,
            companies: companies.length,
            contacts: companies.reduce((sum, c) => sum + c.contacts.length, 0),
            rowsWithErrors: rowsWith('error'),
            rowsWithWarnings: rowsWith('warning'),
        },
        requisites: countRequisites(analysis),
        columns: {
            recognized: file.headers.recognized.map(item => ({
                header: item.header,
                key: item.key,
                title: getImportColumn(item.key).title,
                filledRows: file.columnFill[item.index] ?? 0,
            })),
            unrecognized: file.headers.unrecognized,
            warnings: file.headers.warnings,
        },
        competitors: summarizeCompetitors(rows),
        issues,
        companies: companies.slice(0, Math.max(0, companiesLimit)),
    };
}

function countRequisites({
    companies,
}: ImportAnalysis): ImportPreviewRequisites {
    const result: ImportPreviewRequisites = {
        organization: 0,
        ip: 0,
        withoutAddress: 0,
        withoutInn: 0,
    };
    for (const company of companies) {
        if (!company.canCreateRequisite) {
            result.withoutInn++;
            continue;
        }
        if (company.requisiteType === 'IP') result.ip++;
        else result.organization++;
        if (!company.legalAddress) result.withoutAddress++;
    }
    return result;
}

function summarizeCompetitors(
    rows: readonly NormalizedImportRow[],
): ImportPreviewCompetitors {
    const recognized = new Map<string, ImportPreviewBrandCount>();
    const unrecognized = new Map<string, ImportPreviewRawCount>();
    let recognizedRows = 0;
    let unrecognizedRows = 0;

    for (const row of rows) {
        const match = row.competitor;
        if (!match) continue;
        if (match.recognized) {
            recognizedRows++;
            const key = `${match.brand}|${match.kit ?? ''}`;
            const entry = recognized.get(key) ?? {
                brand: match.brand,
                brandTitle: competitorBrandTitle(match.brand),
                kit: match.kit,
                count: 0,
            };
            entry.count++;
            recognized.set(key, entry);
        } else {
            unrecognizedRows++;
            const key = match.raw.toLowerCase();
            const entry = unrecognized.get(key) ?? { raw: match.raw, count: 0 };
            entry.count++;
            unrecognized.set(key, entry);
        }
    }
    const byCount = <T extends { count: number }>(a: T, b: T) =>
        b.count - a.count;
    return {
        recognizedRows,
        unrecognizedRows,
        recognized: [...recognized.values()].sort(byCount),
        unrecognized: [...unrecognized.values()].sort(byCount),
    };
}
