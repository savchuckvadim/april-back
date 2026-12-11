import { Workbook, type CellValue } from 'exceljs';
import { DataImportError } from '../../shared/data-import.error';

/** Строка листа: номер как в Excel и значения ячеек текстом. */
export interface SheetRow {
    rowNumber: number;
    cells: string[];
}

/**
 * Первый лист xlsx → строки текстом. Пустые строки отбрасываются.
 * `maxRows` — защита от огромных файлов: читаем на одну строку больше
 * лимита (заголовок), дальше решает вызывающий.
 */
export async function readXlsxRows(
    buffer: Buffer,
    maxRows: number,
): Promise<{ rows: SheetRow[]; totalRows: number }> {
    const workbook = new Workbook();
    try {
        // exceljs типизирует load под свой Buffer; байты те же.
        await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
        throw new DataImportError(
            'Не получилось открыть файл как Excel (.xlsx). Сохраните его в Excel как «Книга Excel» и загрузите снова.',
        );
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) {
        throw new DataImportError('В файле Excel нет ни одного листа.');
    }

    const rows: SheetRow[] = [];
    let totalRows = 0;
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
            cells[colNumber - 1] = cellToText(cell.value);
        });
        const filled = Array.from(cells, cell => cell ?? '');
        if (filled.every(cell => cell.trim() === '')) return;
        totalRows++;
        if (rows.length <= maxRows) rows.push({ rowNumber, cells: filled });
    });
    return { rows, totalRows };
}

/** Значение ячейки exceljs → текст, как его видит человек. */
export function cellToText(value: CellValue): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return numberToText(value);
    if (typeof value === 'boolean') return value ? 'да' : 'нет';
    if (value instanceof Date) return dateToText(value);
    if ('richText' in value) return value.richText.map(p => p.text).join('');
    if ('hyperlink' in value) return cellToText(value.text);
    if ('formula' in value || 'sharedFormula' in value) {
        return cellToText(value.result ?? null);
    }
    if ('error' in value) return '';
    return '';
}

/** Целые — без экспоненты (ИНН 615419401852 не должен стать 6.15e+11). */
function numberToText(value: number): string {
    if (Number.isInteger(value) && Math.abs(value) < 1e21) {
        return value.toFixed(0);
    }
    return String(value);
}

function dateToText(value: Date): string {
    const dd = String(value.getUTCDate()).padStart(2, '0');
    const mm = String(value.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}.${mm}.${value.getUTCFullYear()}`;
}
