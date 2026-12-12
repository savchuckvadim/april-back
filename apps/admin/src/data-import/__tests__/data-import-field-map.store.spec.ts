import { NotFoundException } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import type { PortalStoreService } from '@lib/portal-lib/store/portal-store.service';
import { DataImportFieldMapStore } from '../services/data-import-field-map.store';
import { DOMAIN } from './data-import-fields.fixtures';

function setup(raw: string, portal: { id: string } | null = { id: '7' }) {
    const appSettings = {
        resolve: jest.fn().mockResolvedValue({ dataImportFieldMap: raw }),
        save: jest.fn().mockResolvedValue({}),
    };
    const portals = { getPortalByDomain: jest.fn().mockResolvedValue(portal) };
    const store = new DataImportFieldMapStore(
        appSettings as unknown as PortalAppSettingsService,
        portals as unknown as PortalStoreService,
    );
    return { appSettings, portals, store };
}

describe('DataImportFieldMapStore', () => {
    it('читает карту из настроек kpi-sales', async () => {
        const { appSettings, store } = setup('{"region":"UF_CRM_1"}');
        await expect(store.read(DOMAIN)).resolves.toEqual({
            override: { region: 'UF_CRM_1' },
            warnings: [],
        });
        expect(appSettings.resolve).toHaveBeenCalledWith(
            DOMAIN,
            EnumPortalAppCode.kpiSales,
        );
    });

    it('сопоставление пишется через сервис настроек по id портала', async () => {
        const { appSettings, store } = setup('{"region":"UF_CRM_1"}');

        const override = await store.setMapping(DOMAIN, 'segment', 'UF_CRM_2');

        expect(appSettings.save).toHaveBeenCalledWith(
            7,
            EnumPortalAppCode.kpiSales,
            {
                dataImportFieldMap:
                    '{"region":"UF_CRM_1","segment":"UF_CRM_2"}',
            },
        );
        expect(override).toEqual({ region: 'UF_CRM_1', segment: 'UF_CRM_2' });
    });

    it('убрали последнее сопоставление — ключ снимается с портала (null)', async () => {
        const { appSettings, store } = setup('{"region":"UF_CRM_1"}');

        await store.setMapping(DOMAIN, 'region', null);

        expect(appSettings.save).toHaveBeenCalledWith(
            7,
            EnumPortalAppCode.kpiSales,
            { dataImportFieldMap: null },
        );
    });

    it('портала нет — 404, настройки не пишутся', async () => {
        const { appSettings, store } = setup('', null);
        await expect(
            store.setMapping(DOMAIN, 'region', 'UF_CRM_1'),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(appSettings.save).not.toHaveBeenCalled();
    });
});
