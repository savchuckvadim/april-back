import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import iconv from 'iconv-lite';
import { DATA_IMPORT_MAX_FILE_BYTES } from '../constants/data-import.const';
import { DataImportPreviewUseCase } from '../use-cases/data-import-preview.use-case';
import { DataImportTemplateUseCase } from '../use-cases/data-import-template.use-case';

const upload = (text: string, originalname = 'clients.csv') => {
    const buffer = iconv.encode(text, 'win1251');
    return { buffer, originalname, size: buffer.length };
};

describe('DataImportPreviewUseCase', () => {
    const useCase = new DataImportPreviewUseCase();
    const domain = 'april.bitrix24.ru';

    it('csv cp1251 → предпросмотр с компаниями и замечаниями', async () => {
        const preview = await useCase.execute(
            domain,
            upload(
                'Название;ИНН;Контактное лицо\nООО Ромашка;6161000010;Петрова Анна\nОшибка;123;\n',
            ),
        );
        expect(preview.totals).toMatchObject({
            rows: 2,
            companies: 2,
            contacts: 1,
            rowsWithErrors: 1,
        });
        expect(preview.issues[0]).toMatchObject({
            rowNumber: 3,
            level: 'error',
        });
    });

    it('нет файла — 400 с подсказкой', async () => {
        await expect(useCase.execute(domain, undefined)).rejects.toThrow(
            new BadRequestException(
                'Загрузите файл с клиентами (.xlsx или .csv).',
            ),
        );
    });

    it('файл больше лимита — 413', async () => {
        const file = {
            ...upload('Название\nА'),
            size: DATA_IMPORT_MAX_FILE_BYTES + 1,
        };
        await expect(useCase.execute(domain, file)).rejects.toBeInstanceOf(
            PayloadTooLargeException,
        );
    });

    it('ошибка файла целиком (нет колонки «Название») — 400 с текстом библиотеки', async () => {
        await expect(
            useCase.execute(domain, upload('ИНН\n6161000010')),
        ).rejects.toThrow(/Не нашли обязательную колонку «Название»/);
        await expect(
            useCase.execute(domain, upload('Название\nА', 'a.xls')),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('шаблон → предпросмотр: строка-пример читается', async () => {
        const template = await new DataImportTemplateUseCase().execute();
        const preview = await useCase.execute(domain, {
            buffer: template.buffer,
            originalname: template.fileName,
            size: template.buffer.length,
        });
        expect(preview.format).toBe('xlsx');
        expect(preview.totals).toMatchObject({
            rows: 1,
            companies: 1,
            contacts: 1,
            rowsWithErrors: 0,
        });
        expect(preview.requisites.organization).toBe(1);
        expect(preview.companies[0].competitors[0]).toMatchObject({
            brand: 'kons_plus',
            kit: 'Проф',
        });
    });
});
