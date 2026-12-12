import type { ImportPreview } from '@lib/data-import';
import type {
    DataImportStoredAnalysis,
    DataImportStoredPreview,
} from './data-import-session.types';

/** Предпросмотр → то, что храним: без замечаний (они уже в разборе). */
export function toStoredPreview({
    format,
    totals,
    requisites,
    columns,
    competitors,
    companies,
}: ImportPreview): DataImportStoredPreview {
    return { format, totals, requisites, columns, competitors, companies };
}

/** Сохранённый предпросмотр + замечания разбора → предпросмотр как при загрузке. */
export function fromStoredPreview(
    preview: DataImportStoredPreview,
    analysis: Pick<DataImportStoredAnalysis, 'issues'>,
): ImportPreview {
    return { ...preview, issues: analysis.issues };
}
