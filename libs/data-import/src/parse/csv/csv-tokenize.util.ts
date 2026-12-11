/** Разделители, которые узнаём в csv. */
export const CSV_DELIMITERS = [';', ',', '\t'] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

/**
 * Разделитель по первой непустой строке: какого символа больше вне кавычек.
 * Ничья и пустой файл — «;» (русский Excel).
 */
export function detectCsvDelimiter(text: string): CsvDelimiter {
    const firstLine =
        text.split(/\r?\n/).find(line => line.trim().length > 0) ?? '';
    const counts = new Map<CsvDelimiter, number>(
        CSV_DELIMITERS.map(d => [d, 0]),
    );
    let inQuotes = false;
    for (const char of firstLine) {
        if (char === '"') inQuotes = !inQuotes;
        else if (!inQuotes && counts.has(char as CsvDelimiter)) {
            const delimiter = char as CsvDelimiter;
            counts.set(delimiter, (counts.get(delimiter) ?? 0) + 1);
        }
    }
    let best: CsvDelimiter = ';';
    for (const delimiter of CSV_DELIMITERS) {
        if ((counts.get(delimiter) ?? 0) > (counts.get(best) ?? 0)) {
            best = delimiter;
        }
    }
    return best;
}

/** Запись csv: ячейки и номер строки файла, с которой запись начинается. */
export interface CsvRecord {
    lineNumber: number;
    cells: string[];
}

/**
 * Разбор csv по RFC 4180: поля в кавычках могут содержать разделитель и
 * перевод строки, `""` внутри кавычек — одна кавычка. Переводы строк
 * CRLF и LF. Номер строки записи — физическая строка файла (с 1), чтобы
 * человек нашёл её в редакторе.
 */
export function parseCsv(text: string, delimiter: CsvDelimiter): CsvRecord[] {
    const records: CsvRecord[] = [];
    let cells: string[] = [];
    let cell = '';
    let inQuotes = false;
    let line = 1;
    let recordLine = 1;

    const endCell = (): void => {
        cells.push(cell);
        cell = '';
    };
    const endRecord = (): void => {
        endCell();
        records.push({ lineNumber: recordLine, cells });
        cells = [];
    };

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
            if (char === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (char === '"') {
                inQuotes = false;
            } else {
                if (char === '\n') line++;
                cell += char;
            }
            continue;
        }
        if (char === '"' && cell.trim() === '') {
            cell = '';
            inQuotes = true;
        } else if (char === delimiter) {
            endCell();
        } else if (char === '\r' && text[i + 1] === '\n') {
            continue;
        } else if (char === '\n' || char === '\r') {
            endRecord();
            line++;
            recordLine = line;
        } else {
            cell += char;
        }
    }
    if (cell.length > 0 || cells.length > 0) endRecord();
    return records;
}
