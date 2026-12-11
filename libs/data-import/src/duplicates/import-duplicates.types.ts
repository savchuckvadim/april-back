import type {
    BulkDuplicateMatch,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';

/** Совпадения одной компании импорта с порталом. */
export interface ImportCompanyDuplicates {
    groupKey: string;
    rowNumbers: number[];
    title: string;
    inn: string | null;
    matches: BulkDuplicateMatch[];
}

/** Ранее загруженный нашим импортом файл, чьи сущности нашлись дублями. */
export interface ImportDuplicatesFromImport {
    importId: string;
    /** Сколько совпадений пришлось на сущности этой загрузки. */
    matches: number;
}

/** Итог проверки дублей для сводки и интерфейса. */
export interface ImportDuplicatesSummary {
    /** Компаний в загрузке. */
    companies: number;
    /** Ни одного совпадения — будут созданы. */
    newCompanies: number;
    /** Хотя бы одно совпадение. */
    withMatches: number;
    /** Компаний с совпадением по признаку (одна компания — в нескольких). */
    byVia: Record<BulkDuplicateVia, number>;
    /** Совпадений всего. */
    matches: number;
    /** Совпадения с сущностями, созданными нашим импортом. */
    fromImports: {
        /** Компаний загрузки, у которых такое совпадение есть. */
        companies: number;
        matches: number;
        imports: ImportDuplicatesFromImport[];
    };
    /** Команд Битрикса и HTTP-запросов за проверку, длительность. */
    commands: number;
    requests: number;
    durationMs: number;
    warnings: string[];
}

export interface ImportDuplicatesReport {
    summary: ImportDuplicatesSummary;
    /** Только компании с совпадениями, в порядке файла. */
    companies: ImportCompanyDuplicates[];
}
