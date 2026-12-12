import { PbxConcurentBrandCode } from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import { ImportColumnKey } from '../columns/import-column.const';
import { ImportCompanyDraft } from '../group/import-draft.types';
import { ImportFileFormat } from '../parse/import-file.parser';
import { ImportRowIssue } from '../shared/issue.types';

export interface ImportPreviewTotals {
    /** Строк с данными в файле (без заголовка и пустых). */
    rows: number;
    /** Строк, которые не загрузим (нет названия). */
    skippedRows: number;
    companies: number;
    contacts: number;
    rowsWithErrors: number;
    rowsWithWarnings: number;
}

export interface ImportPreviewRequisites {
    /** Реквизит «Организация» (ИНН 10 цифр). */
    organization: number;
    /** Реквизит «ИП» (ИНН 12 цифр). */
    ip: number;
    /** Из них реквизитов без юр. адреса (создаются только с ИНН). */
    withoutAddress: number;
    /** Компании без валидного ИНН. */
    withoutInn: number;
}

export interface ImportPreviewColumn {
    header: string;
    key: ImportColumnKey;
    title: string;
    /**
     * Строк с непустой ячейкой в этой колонке. Нет — предпросмотр сохранён
     * до 13.12.2026, заполненность не считалась.
     */
    filledRows?: number;
}

export interface ImportPreviewColumns {
    recognized: ImportPreviewColumn[];
    unrecognized: string[];
    warnings: string[];
}

export interface ImportPreviewBrandCount {
    brand: PbxConcurentBrandCode;
    brandTitle: string;
    kit: string | null;
    count: number;
}

export interface ImportPreviewRawCount {
    raw: string;
    count: number;
}

export interface ImportPreviewCompetitors {
    /** Строк с распознанным конкурентом. */
    recognizedRows: number;
    /** Строк с нераспознанным (уйдёт в «Другое»). */
    unrecognizedRows: number;
    recognized: ImportPreviewBrandCount[];
    /** Нераспознанные написания по частоте — кандидаты в словарь. */
    unrecognized: ImportPreviewRawCount[];
}

/** Предпросмотр загрузки: что получится из файла, до Битрикса. */
export interface ImportPreview {
    format: ImportFileFormat;
    totals: ImportPreviewTotals;
    requisites: ImportPreviewRequisites;
    columns: ImportPreviewColumns;
    competitors: ImportPreviewCompetitors;
    /** Все замечания по строкам, по возрастанию номера строки. */
    issues: ImportRowIssue[];
    /** Первые компании для показа (сколько — параметр). */
    companies: ImportCompanyDraft[];
}
