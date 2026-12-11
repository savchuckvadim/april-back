/** Уровень замечания: ошибка — данные не годятся, предупреждение — взяли с оговоркой. */
export const IMPORT_ISSUE_LEVELS = ['error', 'warning'] as const;
export type ImportIssueLevel = (typeof IMPORT_ISSUE_LEVELS)[number];

/** Замечание к строке файла: номер строки как в файле и текст для человека. */
export interface ImportRowIssue {
    rowNumber: number;
    level: ImportIssueLevel;
    message: string;
}

/** Сборщик замечаний одной строки — чтобы не таскать rowNumber по функциям. */
export class RowIssueCollector {
    readonly issues: ImportRowIssue[] = [];

    constructor(private readonly rowNumber: number) {}

    error(message: string): void {
        this.issues.push({
            rowNumber: this.rowNumber,
            level: 'error',
            message,
        });
    }

    warning(message: string): void {
        this.issues.push({
            rowNumber: this.rowNumber,
            level: 'warning',
            message,
        });
    }
}
