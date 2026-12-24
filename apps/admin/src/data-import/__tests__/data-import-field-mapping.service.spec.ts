import { BadRequestException } from '@nestjs/common';
import type { DataImportFieldMapStore } from '../services/data-import-field-map.store';
import { DataImportFieldMappingService } from '../services/data-import-field-mapping.service';
import {
    DOMAIN,
    portalFields,
    reportHarness,
    stringField,
} from './data-import-fields.fixtures';

function setup() {
    const harness = reportHarness();
    harness.reader.read.mockResolvedValue(
        portalFields(
            {
                UF_CRM_1791463469310: stringField('Регион (ОП Ростов)'),
                UF_CRM_LIST: { type: 'enumeration', formLabel: 'Источник' },
            },
            {},
            { live: { UF_CRM_CONTACT_KIT: stringField('Комплект человека') } },
        ),
    );
    const service = new DataImportFieldMappingService(
        harness.store as unknown as DataImportFieldMapStore,
        harness.report,
    );
    return { ...harness, service };
}

describe('DataImportFieldMappingService', () => {
    it('подходящее поле портала сохраняется в карту, колонка — mapped', async () => {
        const { store, service } = setup();
        store.setMapping.mockResolvedValue({ region: 'UF_CRM_1791463469310' });

        const row = await service.save(
            DOMAIN,
            'region',
            'uf_crm_1791463469310',
        );

        expect(store.setMapping).toHaveBeenCalledWith(
            DOMAIN,
            'region',
            'UF_CRM_1791463469310',
        );
        expect(row).toMatchObject({
            target: 'region',
            status: 'mapped',
            mapping: { title: 'Регион (ОП Ростов)' },
        });
    });

    it('null убирает сопоставление без проверки поля', async () => {
        const { store, service } = setup();
        store.setMapping.mockResolvedValue({});

        const row = await service.save(DOMAIN, 'region', null);

        expect(store.setMapping).toHaveBeenCalledWith(DOMAIN, 'region', null);
        expect(row.mapping).toBeNull();
        expect(row.status).toBe('missing');
    });

    it('поля нет на портале — 400, настройка не трогается', async () => {
        const { store, service } = setup();

        await expect(
            service.save(DOMAIN, 'region', 'UF_CRM_404'),
        ).rejects.toThrow(/нет среди полей компании/);
        expect(store.setMapping).not.toHaveBeenCalled();
    });

    it('тип не подходит — 400 с названием колонки', async () => {
        const { store, service } = setup();

        const error = await service
            .save(DOMAIN, 'region', 'UF_CRM_LIST')
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as Error).message).toMatch(
            /другого типа \(enumeration\) — колонке «Регион»/,
        );
        expect(store.setMapping).not.toHaveBeenCalled();
    });

    it('цель контакта проверяется по полям контакта', async () => {
        const { store, service } = setup();
        store.setMapping.mockResolvedValue({
            contactCompetitorKit: 'UF_CRM_CONTACT_KIT',
        });

        const row = await service.save(
            DOMAIN,
            'contactCompetitorKit',
            'UF_CRM_CONTACT_KIT',
        );

        expect(row).toMatchObject({ entity: 'contact', status: 'mapped' });
    });

    it('поле только у компании для цели контакта — 400', async () => {
        const { store, service } = setup();

        const error = await service
            .save(DOMAIN, 'contactCompetitorKit', 'UF_CRM_1791463469310')
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as Error).message).toMatch(
            /нет среди полей контакта портала/,
        );
        expect(store.setMapping).not.toHaveBeenCalled();
    });

    it('поле только у контакта для цели компании — 400', async () => {
        const { service } = setup();

        await expect(
            service.save(DOMAIN, 'region', 'UF_CRM_CONTACT_KIT'),
        ).rejects.toThrow(/нет среди полей компании портала/);
    });

    it('не UF-имя — 400', async () => {
        const { service } = setup();
        await expect(service.save(DOMAIN, 'region', 'TITLE')).rejects.toThrow(
            /UF_CRM_/,
        );
    });
});
