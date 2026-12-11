import iconv from 'iconv-lite';
import { Workbook } from 'exceljs';
import { buildImportTemplate } from '../../template/import-template.builder';
import { DataImportError } from '../../shared/data-import.error';
import { decodeCsvBuffer } from '../csv/csv-decode.util';
import { detectCsvDelimiter, parseCsv } from '../csv/csv-tokenize.util';
import { detectImportFileFormat, parseImportFile } from '../import-file.parser';
import { CLIENTS_SAMPLE_CSV } from './fixtures/clients-sample.fixture';

const cp1251 = (text: string): Buffer => iconv.encode(text, 'win1251');

describe('csv: кодировка и разделитель', () => {
    it('cp1251 распознаётся, когда байты не складываются в UTF-8', () => {
        const decoded = decodeCsvBuffer(cp1251('Название;ИНН'));
        expect(decoded).toEqual({
            text: 'Название;ИНН',
            encoding: 'windows-1251',
        });
    });

    it('UTF-8 с BOM и без BOM', () => {
        const bom = Buffer.concat([
            Buffer.from([0xef, 0xbb, 0xbf]),
            Buffer.from('Название'),
        ]);
        expect(decodeCsvBuffer(bom).text).toBe('Название');
        expect(decodeCsvBuffer(Buffer.from('Название', 'utf8')).encoding).toBe(
            'utf-8',
        );
    });

    it('UTF-16LE с BOM (Excel «Юникод-текст»)', () => {
        const buf = Buffer.concat([
            Buffer.from([0xff, 0xfe]),
            Buffer.from('Название\tИНН', 'utf16le'),
        ]);
        expect(decodeCsvBuffer(buf).text).toBe('Название\tИНН');
    });

    it.each([
        ['a;b;c', ';'],
        ['a,b,c', ','],
        ['a\tb\tc', '\t'],
        ['"a;b",c,d', ','],
        ['', ';'],
    ] as const)('разделитель в «%s» → «%s»', (line, expected) => {
        expect(detectCsvDelimiter(line)).toBe(expected);
    });

    it('кавычки по RFC 4180: разделитель, "" и перевод строки внутри поля', () => {
        const records = parseCsv(
            'a;"b;c";"d ""x"""\r\n"много\nстрок";2\n',
            ';',
        );
        expect(records).toEqual([
            { lineNumber: 1, cells: ['a', 'b;c', 'd "x"'] },
            { lineNumber: 2, cells: ['много\nстрок', '2'] },
        ]);
    });
});

describe('parseImportFile', () => {
    it('csv cp1251 с «;»: заголовки по синонимам, строки с номерами', async () => {
        const parsed = await parseImportFile({
            buffer: cp1251(CLIENTS_SAMPLE_CSV),
            fileName: 'sdelki.csv',
        });

        expect(parsed.format).toBe('csv');
        expect(parsed.headers.recognized.map(h => h.key)).toEqual([
            'inn',
            'title',
            'fullName',
            'specialistEmail',
            'specialistMobilePhone',
            'specialistMobilePhone',
            'comment',
            'region',
            'segment',
            'competitor',
        ]);
        expect(parsed.headers.unrecognized).toEqual([
            'Ответственный',
            'Стадия',
        ]);
        expect(parsed.rows).toHaveLength(7);
        const lutik = parsed.rows.find(r => r.rowNumber === 4);
        expect(lutik?.values.title).toBe('ООО "Лютик"');
        expect(lutik?.values.specialistMobilePhone).toBe(
            '+7 (863) 300-00-03, +7 900 300-00-03 , доп. личный',
        );
        expect(parsed.rows[0].values.competitor).toBe(
            'Система Главбух 106171,8',
        );
    });

    it('xlsx: шаблон читается обратно — все колонки и строка-пример', async () => {
        const parsed = await parseImportFile({
            buffer: await buildImportTemplate(),
            fileName: 'шаблон.xlsx',
        });

        expect(parsed.format).toBe('xlsx');
        expect(parsed.headers.unrecognized).toEqual([]);
        expect(parsed.headers.recognized).toHaveLength(18);
        expect(parsed.rows).toHaveLength(1);
        expect(parsed.rows[0]).toMatchObject({
            rowNumber: 2,
            values: {
                title: 'ООО «Ромашка»',
                inn: '7707083893',
                currency: 'RUB',
            },
        });
    });

    it('xlsx: ИНН числом не уходит в экспоненту, пустые строки пропускаются', async () => {
        const wb = new Workbook();
        const sheet = wb.addWorksheet('Лист1');
        sheet.addRow(['Наименование', 'ИНН', 'Почта']);
        sheet.addRow([]);
        sheet.addRow([
            'ИП Тестова',
            616100000015,
            { text: 'a@b.test', hyperlink: 'mailto:a@b.test' },
        ]);
        const buffer = Buffer.from(await wb.xlsx.writeBuffer());

        const parsed = await parseImportFile({ buffer, fileName: 'f.XLSX' });
        expect(parsed.rows).toHaveLength(1);
        expect(parsed.rows[0].rowNumber).toBe(3);
        expect(parsed.rows[0].values).toMatchObject({
            title: 'ИП Тестова',
            inn: '616100000015',
            specialistEmail: 'a@b.test',
        });
    });

    it('нет обязательной колонки «Название» — понятная ошибка', async () => {
        await expect(
            parseImportFile({
                buffer: Buffer.from('ИНН;Почта\n123;a@b.ru'),
                fileName: 'a.csv',
            }),
        ).rejects.toThrow('Не нашли обязательную колонку «Название»');
    });

    it('строк больше лимита — ошибка с числами', async () => {
        const text = ['Название', 'А', 'Б', 'В'].join('\n');
        await expect(
            parseImportFile({
                buffer: Buffer.from(text),
                fileName: 'a.csv',
                maxRows: 2,
            }),
        ).rejects.toThrow('В файле 3 строк — больше допустимых 2');
    });

    it('пустой файл и файл только с заголовком — ошибки', async () => {
        await expect(
            parseImportFile({ buffer: Buffer.from(''), fileName: 'a.csv' }),
        ).rejects.toBeInstanceOf(DataImportError);
        await expect(
            parseImportFile({
                buffer: Buffer.from('Название;ИНН\n'),
                fileName: 'a.csv',
            }),
        ).rejects.toThrow('нет ни одной строки с данными');
    });

    it('битый xlsx и неподдерживаемое расширение', async () => {
        await expect(
            parseImportFile({
                buffer: Buffer.from('not zip'),
                fileName: 'a.xlsx',
            }),
        ).rejects.toThrow('Не получилось открыть файл как Excel');
        expect(() => detectImportFileFormat('a.xls')).toThrow(
            '.xls пересохраните',
        );
    });
});
