import { Response } from 'express';
import { DataImportController } from '../data-import.controller';
import { DataImportUploadResponseDto } from '../dto/data-import-session.dto';
import { DataImportTemplateUseCase } from '../use-cases/data-import-template.use-case';
import { DataImportUploadUseCase } from '../use-cases/data-import-upload.use-case';

describe('DataImportController', () => {
    const template = {
        execute: jest.fn().mockResolvedValue({
            buffer: Buffer.from('xlsx'),
            fileName: 'shablon.xlsx',
            mimeType:
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
    };
    const preview = { execute: jest.fn() };
    const controller = new DataImportController(
        template as unknown as DataImportTemplateUseCase,
        preview as unknown as DataImportUploadUseCase,
    );

    it('шаблон отдаётся самим файлом через res — мимо обёртки { resultCode, data }', async () => {
        const res = { setHeader: jest.fn(), send: jest.fn() };
        await controller.downloadTemplate(
            { format: 'csv' },
            res as unknown as Response,
        );
        expect(template.execute).toHaveBeenCalledWith('csv');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            'attachment; filename="shablon.xlsx"',
        );
        expect(res.send).toHaveBeenCalledWith(Buffer.from('xlsx'));
    });

    it('предпросмотр передаёт домен, автора и файл в use-case загрузки', async () => {
        const result = {
            totals: { rows: 1 },
            importId: 'abc',
        } as unknown as DataImportUploadResponseDto;
        preview.execute.mockResolvedValue(result);
        const file = {
            buffer: Buffer.from('x'),
            originalname: 'a.csv',
            size: 1,
        } as Express.Multer.File;

        const dto = { domain: 'april.bitrix24.ru', requesterUserId: '447' };
        await expect(controller.preview(file, dto)).resolves.toBe(result);
        expect(preview.execute).toHaveBeenCalledWith(dto, file);
    });
});
