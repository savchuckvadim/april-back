import { NotFoundException } from '@nestjs/common';
import iconv from 'iconv-lite';
import { PBXService } from '@lib/pbx';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import {
    DATA_IMPORT_PREFLIGHT_UNAVAILABLE,
    DataImportPreflightService,
} from '../services/data-import-preflight.service';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportPreflightUseCase } from '../use-cases/data-import-preflight.use-case';
import { DataImportPreviewUseCase } from '../use-cases/data-import-preview.use-case';
import {
    DATA_IMPORT_PREVIEW_UNAVAILABLE,
    DataImportSavedPreviewUseCase,
} from '../use-cases/data-import-saved-preview.use-case';
import {
    DATA_IMPORT_ANALYSIS_EXPIRED,
    DATA_IMPORT_NOT_FOUND,
    DataImportStatusUseCase,
} from '../use-cases/data-import-status.use-case';
import { DataImportUploadUseCase } from '../use-cases/data-import-upload.use-case';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

/** Повторное открытие загрузки: предпросмотр и проверка перед записью. */

const CSV =
    'Название;ИНН;Контактное лицо\nООО Ромашка;6161000010;Петрова Анна\nЛютик;123;\n';

const upload = (text: string) => {
    const buffer = iconv.encode(text, 'win1251');
    return { buffer, originalname: 'clients.csv', size: buffer.length };
};

const settings = {
    resolve: jest.fn().mockResolvedValue({
        batchSize: 50,
        pauseMs: 0,
        maxParallel: 3,
        maxRows: 20000,
    }),
    fieldMapOverride: jest
        .fn()
        .mockResolvedValue({ override: {}, warnings: ['битая карта'] }),
} as unknown as DataImportSettingsResolver;

const setup = (options: { pbxFails?: boolean } = {}) => {
    const { store, writeStore } = makeStore();
    const status = new DataImportStatusUseCase(store, writeStore);
    const api = {
        call: jest.fn().mockResolvedValue({ result: {} }),
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(),
    };
    const pbx = {
        init: options.pbxFails
            ? jest.fn().mockRejectedValue(new Error('down'))
            : jest.fn().mockResolvedValue({
                  bitrix: { api },
                  PortalModel: {
                      getCompanyFieldByCode: () => undefined,
                      getContactField: () => undefined,
                      getFieldBitrixId: () => '',
                  },
              }),
    };
    return {
        store,
        api,
        upload: new DataImportUploadUseCase(
            new DataImportPreviewUseCase(),
            settings,
            store,
            writeStore,
        ),
        savedPreview: new DataImportSavedPreviewUseCase(store, status),
        preflight: new DataImportPreflightUseCase(
            store,
            status,
            new DataImportPreflightService(
                pbx as unknown as PBXService,
                settings,
            ),
        ),
    };
};

const actor = { domain: DOMAIN, requesterUserId: '447' };

describe('предпросмотр сохранённой загрузки', () => {
    it('отдаёт тот же предпросмотр, что загрузка файла, с номером загрузки', async () => {
        const { upload: uploadUseCase, savedPreview } = setup();
        const uploaded = await uploadUseCase.execute(actor, upload(CSV));
        const { previousUpload, ...expected } = uploaded;
        expect(previousUpload).toBeNull();
        expect(expected.issues.length).toBeGreaterThan(0);

        const saved = await savedPreview.execute(DOMAIN, uploaded.importId);
        expect(saved).toEqual(expected);
    });

    it('замечания по строкам хранятся один раз — в разборе, не в предпросмотре', async () => {
        const { upload: uploadUseCase, store } = setup();
        const { importId } = await uploadUseCase.execute(actor, upload(CSV));
        const stored = await store.getPreview(DOMAIN, importId);
        expect(stored).not.toBeNull();
        expect(stored).not.toHaveProperty('issues');
    });

    it('чужой портал или нет загрузки — 404 «загрузка не найдена»', async () => {
        const { upload: uploadUseCase, savedPreview } = setup();
        const { importId } = await uploadUseCase.execute(actor, upload(CSV));
        await expect(
            savedPreview.execute('other.bitrix24.ru', importId),
        ).rejects.toThrow(DATA_IMPORT_NOT_FOUND);
    });

    it('сессия есть, а предпросмотра нет (истёк или загрузка до выкладки) — 404 с понятным текстом', async () => {
        const { store, savedPreview } = setup();
        await store.saveSession(makeSession());
        await store.saveAnalysis(DOMAIN, 'imp1', { companies: [], issues: [] });
        const error: unknown = await savedPreview
            .execute(DOMAIN, 'imp1')
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).message).toBe(
            DATA_IMPORT_PREVIEW_UNAVAILABLE,
        );
    });
});

describe('проверка перед записью', () => {
    it('отдаёт замечания, ничего не ставит в очередь и не пишет в Битрикс', async () => {
        const { upload: uploadUseCase, preflight, api, store } = setup();
        const { importId } = await uploadUseCase.execute(actor, upload(CSV));

        const result = await preflight.execute(DOMAIN, importId);
        expect(result.warnings).toContain('битая карта');
        expect(api.addCmdBatch).not.toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
        const methods = api.call.mock.calls.map(([method]: [string]) => method);
        expect(
            methods.every(
                method =>
                    method.endsWith('.fields') || method.endsWith('.list'),
            ),
        ).toBe(true);
        expect((await store.getSession(DOMAIN, importId))?.status).toBe(
            DATA_IMPORT_STATUS.uploaded,
        );
    });

    it('портал не ответил — одно замечание об этом', async () => {
        const { upload: uploadUseCase, preflight } = setup({ pbxFails: true });
        const { importId } = await uploadUseCase.execute(actor, upload(CSV));
        await expect(preflight.execute(DOMAIN, importId)).resolves.toEqual({
            warnings: [DATA_IMPORT_PREFLIGHT_UNAVAILABLE],
        });
    });

    it('нет загрузки — 404; разбор истёк — 404 с понятным текстом', async () => {
        const { store, preflight } = setup();
        await expect(preflight.execute(DOMAIN, 'imp1')).rejects.toThrow(
            DATA_IMPORT_NOT_FOUND,
        );
        await store.saveSession(makeSession());
        await expect(preflight.execute(DOMAIN, 'imp1')).rejects.toThrow(
            DATA_IMPORT_ANALYSIS_EXPIRED,
        );
    });
});
