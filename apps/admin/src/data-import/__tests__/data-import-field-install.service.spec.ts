import type { PbxCompanyInstallFieldUseCase } from '@app/pbx-install/company/use-cases/pbx-company-install-field.use-case';
import { DataImportFieldInstallService } from '../services/data-import-field-install.service';
import {
    DOMAIN,
    portalFields,
    reportHarness,
    stringField,
} from './data-import-fields.fixtures';

function setup() {
    const harness = reportHarness();
    const installer = { installCompanyFields: jest.fn().mockResolvedValue({}) };
    const service = new DataImportFieldInstallService(
        harness.report,
        installer as unknown as PbxCompanyInstallFieldUseCase,
    );
    return { ...harness, installer, service };
}

const installedKit = portalFields(
    { UF_CRM_OP_IMPORT_CONCURENT_KIT: stringField('Комплект конкурента') },
    { op_import_concurent_kit: 'UF_CRM_OP_IMPORT_CONCURENT_KIT' },
);

describe('DataImportFieldInstallService', () => {
    it('ставит наше поле установщиком компании одним полем', async () => {
        const { reader, installer, service } = setup();
        reader.read
            .mockResolvedValueOnce(portalFields({}))
            .mockResolvedValueOnce(installedKit);

        const result = await service.install(DOMAIN, 'competitorKit');

        expect(installer.installCompanyFields).toHaveBeenCalledTimes(1);
        expect(installer.installCompanyFields).toHaveBeenCalledWith({
            domain: DOMAIN,
            fields: [
                expect.objectContaining({
                    code: 'op_import_concurent_kit',
                    bxFieldName: 'OP_IMPORT_CONCURENT_KIT',
                    type: 'string',
                    isMultiple: false,
                }),
            ],
        });
        expect(result).toMatchObject({
            changed: true,
            fieldName: 'UF_CRM_OP_IMPORT_CONCURENT_KIT',
            row: { status: 'our_installed' },
        });
        // До установки — обычное чтение, после — модель мимо кэшей.
        expect(reader.read).toHaveBeenNthCalledWith(1, DOMAIN, false);
        expect(reader.read).toHaveBeenNthCalledWith(2, DOMAIN, true);
    });

    it('уже стоит — без изменений и без вызова установщика', async () => {
        const { reader, installer, service } = setup();
        reader.read.mockResolvedValue(installedKit);

        const result = await service.install(DOMAIN, 'competitorKit');

        expect(installer.installCompanyFields).not.toHaveBeenCalled();
        expect(result).toMatchObject({
            changed: false,
            fieldName: 'UF_CRM_OP_IMPORT_CONCURENT_KIT',
        });
    });

    it('поле есть на портале, но не в модели — ставится заново (запись в модель)', async () => {
        const { reader, installer, service } = setup();
        reader.read
            .mockResolvedValueOnce(
                portalFields({
                    UF_CRM_OP_IMPORT_CONCURENT_KIT: stringField('Комплект'),
                }),
            )
            .mockResolvedValueOnce(installedKit);

        const result = await service.install(DOMAIN, 'competitorKit');

        expect(installer.installCompanyFields).toHaveBeenCalledTimes(1);
        expect(result.changed).toBe(true);
    });

    it('у колонки нет своего поля — 400', async () => {
        const { installer, service } = setup();
        await expect(service.install(DOMAIN, 'listNameList')).rejects.toThrow(
            /нет своего поля/,
        );
        expect(installer.installCompanyFields).not.toHaveBeenCalled();
    });

    it('поле с нашим именем другого типа — 400, установщик не зовётся', async () => {
        const { reader, installer, service } = setup();
        reader.read.mockResolvedValue(
            portalFields({ UF_CRM_OP_IMPORT_AMOUNT: stringField('Сумма') }),
        );

        await expect(service.install(DOMAIN, 'amount')).rejects.toThrow(
            /другого типа/,
        );
        expect(installer.installCompanyFields).not.toHaveBeenCalled();
    });

    it('ошибка установщика не глотается', async () => {
        const { reader, installer, service } = setup();
        reader.read.mockResolvedValue(portalFields({}));
        installer.installCompanyFields.mockRejectedValue(
            new Error('В битриксе не удалось изменить ни одного поля'),
        );

        await expect(service.install(DOMAIN, 'region')).rejects.toThrow(
            /не удалось/,
        );
    });
});
