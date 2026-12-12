import {
    IMPORT_COLUMNS,
    XLSX_MIME_TYPE,
    analyzeImportFile,
} from '@lib/data-import';
import { csvCell } from '../services/import-csv-template.builder';
import { DataImportTemplateUseCase } from '../use-cases/data-import-template.use-case';

describe('DataImportTemplateUseCase', () => {
    const useCase = new DataImportTemplateUseCase();

    it('по умолчанию — xlsx (zip-архив, не JSON)', async () => {
        const file = await useCase.execute();
        expect(file.mimeType).toBe(XLSX_MIME_TYPE);
        expect(file.fileName).toMatch(/\.xlsx$/);
        // Сигнатура zip «PK» — xlsx настоящий, а не текст ответа.
        expect(file.buffer.subarray(0, 2).toString('latin1')).toBe('PK');
    });

    it('csv: UTF-8 с BOM, «;», заголовки всех колонок и строка-пример', async () => {
        const file = await useCase.execute('csv');
        expect(file.fileName).toMatch(/\.csv$/);
        expect(file.mimeType).toContain('text/csv');
        const text = file.buffer.toString('utf8');
        expect(text.charCodeAt(0)).toBe(0xfeff);
        const [header, example] = text.slice(1).trim().split('\r\n');
        expect(header.split(';')).toEqual(
            IMPORT_COLUMNS.map(column => csvCell(column.title)),
        );
        expect(example).toContain(IMPORT_COLUMNS[0].example);
    });

    it('csv-шаблон читается нашим же разбором: все колонки распознаны', async () => {
        const file = await useCase.execute('csv');
        const analysis = await analyzeImportFile({
            buffer: file.buffer,
            fileName: file.fileName,
        });
        expect(analysis.file.headers.unrecognized).toEqual([]);
        expect(analysis.file.headers.missingRequired).toEqual([]);
        expect(analysis.file.headers.recognized).toHaveLength(
            IMPORT_COLUMNS.length,
        );
        expect(analysis.rows).toHaveLength(1);
    });

    it('csvCell: кавычки только когда нужно', () => {
        expect(csvCell('ООО Ромашка')).toBe('ООО Ромашка');
        expect(csvCell('a;b')).toBe('"a;b"');
        expect(csvCell('ООО «Ромашка» "плюс"')).toBe(
            '"ООО «Ромашка» ""плюс"""',
        );
    });
});
