import { compactText, cleanText } from '../shared/text.util';
import {
    IMPORT_COLUMNS,
    ImportColumnKey,
    getImportColumn,
} from './import-column.const';

/** Распознанный заголовок файла. */
export interface RecognizedHeader {
    /** Номер колонки в файле, с 0. */
    index: number;
    header: string;
    key: ImportColumnKey;
}

/** Итог сопоставления заголовков файла с колонками импорта. */
export interface HeaderMatchResult {
    recognized: RecognizedHeader[];
    /** Заголовки, которые не узнали: не ошибка, просто не загрузим. */
    unrecognized: string[];
    /** Обязательные колонки, которых нет в файле. */
    missingRequired: ImportColumnKey[];
    /** Замечания к файлу целиком (повторы колонок и т.п.). */
    warnings: string[];
}

/** Сжатое написание → ключ колонки. Собирается один раз. */
const HEADER_INDEX: ReadonlyMap<string, ImportColumnKey> = (() => {
    const index = new Map<string, ImportColumnKey>();
    for (const column of IMPORT_COLUMNS) {
        const spellings: readonly string[] = [
            column.title,
            column.key,
            ...column.synonyms,
        ];
        for (const spelling of spellings) {
            const compact = compactText(spelling);
            if (compact && !index.has(compact)) index.set(compact, column.key);
        }
    }
    return index;
})();

/** Ключ колонки по заголовку; «*» обязательности и регистр не важны. */
export function matchHeader(header: string): ImportColumnKey | null {
    const compact = compactText(header);
    return compact ? (HEADER_INDEX.get(compact) ?? null) : null;
}

/**
 * Сопоставляет строку заголовков файла с колонками импорта.
 * Пустые заголовки пропускаются молча (в выгрузках бывают «;;»).
 */
export function matchHeaders(headers: readonly string[]): HeaderMatchResult {
    const recognized: RecognizedHeader[] = [];
    const unrecognized: string[] = [];

    headers.forEach((raw, index) => {
        const header = cleanText(raw);
        if (!header) return;
        const key = matchHeader(header);
        if (key) recognized.push({ index, header, key });
        else unrecognized.push(header);
    });

    const presentKeys = new Set(recognized.map(item => item.key));
    const missingRequired = IMPORT_COLUMNS.filter(
        column => column.required && !presentKeys.has(column.key),
    ).map(column => column.key);

    return {
        recognized,
        unrecognized,
        missingRequired,
        warnings: repeatedColumnWarnings(recognized),
    };
}

function repeatedColumnWarnings(recognized: RecognizedHeader[]): string[] {
    const byKey = new Map<ImportColumnKey, string[]>();
    for (const item of recognized) {
        byKey.set(item.key, [...(byKey.get(item.key) ?? []), item.header]);
    }
    const warnings: string[] = [];
    for (const [key, headers] of byKey) {
        const column = getImportColumn(key);
        if (headers.length < 2 || column.multi) continue;
        warnings.push(
            `Колонки ${headers.map(h => `«${h}»`).join(', ')} ` +
                `распознаны как «${column.title}» — берём первое непустое значение.`,
        );
    }
    return warnings;
}
