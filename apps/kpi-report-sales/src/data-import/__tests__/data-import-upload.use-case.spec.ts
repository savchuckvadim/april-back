import { BadRequestException } from '@nestjs/common';
import iconv from 'iconv-lite';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportPreviewUseCase } from '../use-cases/data-import-preview.use-case';
import { DataImportUploadUseCase } from '../use-cases/data-import-upload.use-case';
import { DOMAIN, makeStore } from './fixtures/data-import.fakes';

const upload = (text: string) => {
    const buffer = iconv.encode(text, 'win1251');
    return { buffer, originalname: 'clients.csv', size: buffer.length };
};

const CSV =
    'Название;ИНН;Контактное лицо\nООО Ромашка;6161000010;Петрова Анна\nЛютик;;\n';

describe('DataImportUploadUseCase', () => {
    const settings = (maxRows = 20000) =>
        ({
            resolve: jest.fn().mockResolvedValue({
                batchSize: 50,
                pauseMs: 3000,
                maxParallel: 3,
                maxRows,
            }),
        }) as unknown as DataImportSettingsResolver;

    it('сохраняет сессию и разбор, отдаёт importId; повтор того же файла — флаг прошлой загрузки', async () => {
        const { store, writeStore } = makeStore();
        const useCase = new DataImportUploadUseCase(
            new DataImportPreviewUseCase(),
            settings(),
            store,
            writeStore,
        );
        const actor = { domain: DOMAIN, requesterUserId: '447' };

        const first = await useCase.execute(actor, upload(CSV));
        expect(first.importId).toMatch(/^[0-9a-f]{32}$/);
        expect(first.previousUpload).toBeNull();
        const session = await store.getSession(DOMAIN, first.importId);
        expect(session).toMatchObject({
            createdByUserId: '447',
            fileName: 'clients.csv',
            status: 'uploaded',
            totals: { rows: 2, companies: 2, contacts: 1 },
        });
        expect(session?.fileSha256).toMatch(/^[0-9a-f]{64}$/);
        const analysis = await store.getAnalysis(DOMAIN, first.importId);
        expect(analysis?.companies).toHaveLength(2);

        const second = await useCase.execute(
            { domain: DOMAIN, requesterUserId: '5' },
            upload(CSV),
        );
        expect(second.importId).not.toBe(first.importId);
        expect(second.previousUpload).toMatchObject({
            importId: first.importId,
            fileName: 'clients.csv',
            uploadedByUserId: '447',
        });
    });

    it('лимит строк берётся из настроек портала', async () => {
        const { store, writeStore } = makeStore();
        const useCase = new DataImportUploadUseCase(
            new DataImportPreviewUseCase(),
            settings(1),
            store,
            writeStore,
        );
        await expect(
            useCase.execute(
                { domain: DOMAIN, requesterUserId: '1' },
                upload(CSV),
            ),
        ).rejects.toBeInstanceOf(BadRequestException);
    });
});
