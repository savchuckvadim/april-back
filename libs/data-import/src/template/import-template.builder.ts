import { Workbook, type Worksheet } from 'exceljs';
import { IMPORT_COLUMNS } from '../columns/import-column.const';

export const IMPORT_TEMPLATE_DATA_SHEET = 'Данные';
export const IMPORT_TEMPLATE_HELP_SHEET = 'Как заполнять';
export const IMPORT_TEMPLATE_FILE_NAME = 'shablon-zagruzki-klientov.xlsx';
export const XLSX_MIME_TYPE =
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const REQUIRED_FILL = 'FFFDE9D9';
const HEADER_FILL = 'FFE8F0FE';

/**
 * Шаблон загрузки клиентов: лист «Данные» (заголовки + строка-пример)
 * и лист «Как заполнять» (что писать в каждую колонку).
 *
 * Заголовки — ровно `title` колонок, поэтому заполненный шаблон
 * распознаётся без синонимов. Колонки с цифрами (ИНН, телефоны) — текстовые,
 * чтобы Excel не съел ведущие нули и не превратил ИНН в 6,1E+11.
 */
export async function buildImportTemplate(): Promise<Buffer> {
    const workbook = new Workbook();
    workbook.creator = 'April';
    fillDataSheet(workbook.addWorksheet(IMPORT_TEMPLATE_DATA_SHEET));
    fillHelpSheet(workbook.addWorksheet(IMPORT_TEMPLATE_HELP_SHEET));
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
}

function fillDataSheet(sheet: Worksheet): void {
    sheet.columns = IMPORT_COLUMNS.map(column => ({
        header: column.title,
        key: column.key,
        width: Math.max(16, column.title.length + 4),
        style: { numFmt: '@' },
    }));
    sheet.addRow(
        Object.fromEntries(
            IMPORT_COLUMNS.map(column => [column.key, column.example]),
        ),
    );

    const header = sheet.getRow(1);
    header.font = { bold: true };
    IMPORT_COLUMNS.forEach((column, index) => {
        header.getCell(index + 1).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: column.required ? REQUIRED_FILL : HEADER_FILL },
        };
    });
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

function fillHelpSheet(sheet: Worksheet): void {
    sheet.columns = [
        { header: 'Колонка', key: 'title', width: 32 },
        { header: 'Обязательная', key: 'required', width: 14 },
        { header: 'Что писать', key: 'hint', width: 90 },
        { header: 'Пример', key: 'example', width: 36 },
    ];
    for (const column of IMPORT_COLUMNS) {
        sheet.addRow({
            title: column.title,
            required: column.required ? 'да' : 'нет',
            hint: column.hint,
            example: column.example,
        });
    }
    sheet.getRow(1).font = { bold: true };
    sheet.getColumn('hint').alignment = { wrapText: true, vertical: 'top' };

    const notes = [
        'Порядок колонок любой, лишние колонки не мешают — их просто не загрузим.',
        'Одна строка — одна пара «компания + контактное лицо». Несколько людей одной компании — несколько строк с одинаковым ИНН или названием.',
        'Строку-пример на листе «Данные» замените своими данными.',
    ];
    sheet.addRow({});
    for (const note of notes) sheet.addRow({ title: note });
}
