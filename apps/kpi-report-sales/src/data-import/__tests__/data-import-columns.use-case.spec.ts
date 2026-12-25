import { NotFoundException } from '@nestjs/common';
import iconv from 'iconv-lite';
import { importTargetOwnField } from '@lib/data-import';
import { PortalEmployeesService } from '@lib/bx-department/services/portal-employees.service';
import { PBXService } from '@lib/pbx';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportColumnsUseCase } from '../use-cases/data-import-columns.use-case';
import { DataImportEmployeesUseCase } from '../use-cases/data-import-employees.use-case';
import { DataImportPreviewUseCase } from '../use-cases/data-import-preview.use-case';
import { DATA_IMPORT_PREVIEW_UNAVAILABLE } from '../use-cases/data-import-saved-preview.use-case';
import {
    DATA_IMPORT_NOT_FOUND,
    DataImportStatusUseCase,
} from '../use-cases/data-import-status.use-case';
import { DataImportUploadUseCase } from '../use-cases/data-import-upload.use-case';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

const CSV =
    'Название;Регион;Сегмент;Телефон компании;Стадия\n' +
    'ООО Ромашка;Ростовская область;;+7 900 000-00-03;Холодные\n' +
    'Лютик;Ростовская область;;;Холодные\n';

const upload = () => {
    const buffer = iconv.encode(CSV, 'win1251');
    return { buffer, originalname: 'clients.csv', size: buffer.length };
};

const REGION_FIELD = importTargetOwnField('region')?.fieldName ?? '';
const REGION_CODE = importTargetOwnField('region')?.code ?? '';

const settings = {
    resolve: jest.fn().mockResolvedValue({
        batchSize: 50,
        pauseMs: 0,
        maxParallel: 3,
        maxRows: 20000,
    }),
    fieldMapOverride: jest
        .fn()
        .mockResolvedValue({ override: {}, warnings: [] }),
} as unknown as DataImportSettingsResolver;

const setup = (options: { pbxFails?: boolean } = {}) => {
    const { store, writeStore } = makeStore();
    const status = new DataImportStatusUseCase(store, writeStore);
    const api = {
        call: jest.fn().mockResolvedValue({
            result: { [REGION_FIELD]: { type: 'string', formLabel: 'Регион' } },
        }),
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(),
    };
    // Наше «Регион» стоит и записано в модель портала, «Сегмента» нет.
    const field = { code: REGION_CODE };
    const pbx = {
        init: options.pbxFails
            ? jest.fn().mockRejectedValue(new Error('down'))
            : jest.fn().mockResolvedValue({
                  bitrix: { api },
                  PortalModel: {
                      getCompanyFieldByCode: (code: string) =>
                          code === REGION_CODE ? field : undefined,
                      getContactField: () => undefined,
                      getFieldBitrixId: () => REGION_FIELD,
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
        columns: new DataImportColumnsUseCase(
            store,
            status,
            pbx as unknown as PBXService,
            settings,
        ),
    };
};

const actor = { domain: DOMAIN, requesterUserId: '447' };

describe('колонки файла и куда они запишутся', () => {
    it('запишем / пропустим (поля нет) / пустая / не распознали — без записи в Битрикс', async () => {
        const { upload: uploadUseCase, columns, api } = setup();
        const { importId } = await uploadUseCase.execute(actor, upload());

        const result = await columns.execute(DOMAIN, importId);

        expect(result.portalChecked).toBe(true);
        expect(result.columns.map(c => [c.header, c.outcome])).toEqual([
            ['Название', 'write'],
            ['Регион', 'write'],
            ['Сегмент', 'empty'],
            ['Телефон компании', 'write'],
            ['Стадия', 'unrecognized'],
        ]);
        expect(result.columns[1].destinations[0]).toMatchObject({
            fieldName: REGION_FIELD,
            outcome: 'write',
        });
        expect(result.columns[2].destinations[0]).toMatchObject({
            outcome: 'no_field',
            problem: 'missing',
        });
        expect(result.columns[3].filledRows).toBe(1);
        expect(api.call.mock.calls.map(([method]: [string]) => method)).toEqual(
            ['crm.company.fields', 'crm.contact.fields'],
        );
        expect(api.addCmdBatch).not.toHaveBeenCalled();
    });

    it('портал не ответил — ответ есть, поля компании «не проверены»', async () => {
        const { upload: uploadUseCase, columns } = setup({ pbxFails: true });
        const { importId } = await uploadUseCase.execute(actor, upload());

        const result = await columns.execute(DOMAIN, importId);

        expect(result.portalChecked).toBe(false);
        expect(result.columns[1]).toMatchObject({
            header: 'Регион',
            outcome: 'unchecked',
        });
        expect(result.columns[0].outcome).toBe('write');
    });

    it('нет загрузки — 404; предпросмотра уже нет — 404 с понятным текстом', async () => {
        const { store, columns } = setup();
        await expect(columns.execute(DOMAIN, 'imp1')).rejects.toThrow(
            DATA_IMPORT_NOT_FOUND,
        );
        await store.saveSession(makeSession());
        const error: unknown = await columns
            .execute(DOMAIN, 'imp1')
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).message).toBe(
            DATA_IMPORT_PREVIEW_UNAVAILABLE,
        );
    });
});

describe('сотрудники портала для выбора ответственных', () => {
    it('все активные сотрудники портала — из общего сервиса, домен в нижнем регистре', async () => {
        const items = [
            { id: 1, name: 'Петрова Анна', position: null, departments: [] },
        ];
        // Общий сервис знает и email — в ответ приложения он не попадает.
        const service = {
            list: jest
                .fn()
                .mockResolvedValue(
                    items.map(item => ({ ...item, email: 'anna@company.ru' })),
                ),
        };
        const useCase = new DataImportEmployeesUseCase(
            service as unknown as PortalEmployeesService,
        );

        await expect(useCase.execute('April.Bitrix24.ru')).resolves.toEqual({
            items,
        });
        expect(service.list).toHaveBeenCalledWith('april.bitrix24.ru');
    });
});
