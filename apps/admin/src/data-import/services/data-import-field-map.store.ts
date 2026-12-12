import { Injectable, NotFoundException } from '@nestjs/common';
import {
    editImportFieldMapSetting,
    ImportFieldMapOverride,
    ImportFieldTarget,
    parseImportFieldMapSetting,
} from '@lib/data-import';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalStoreService } from '@lib/portal-lib/store/portal-store.service';

/** Карта полей портала из настройки и что в ней не разобралось. */
export interface DataImportFieldMapState {
    override: ImportFieldMapOverride;
    warnings: string[];
}

/**
 * Карта полей загрузки портала — настройка kpi-sales `data_import_field_map`.
 * Читает и пишет только через сервис настроек (проверка JSON, сброс кэша
 * приложений), своей таблицы нет. Без bitrix-состояния.
 */
@Injectable()
export class DataImportFieldMapStore {
    constructor(
        private readonly appSettings: PortalAppSettingsService,
        private readonly portals: PortalStoreService,
    ) {}

    async read(domain: string): Promise<DataImportFieldMapState> {
        return parseImportFieldMapSetting(await this.raw(domain));
    }

    /** Сопоставить колонку с полем (UF-имя) или убрать сопоставление (null). */
    async setMapping(
        domain: string,
        target: ImportFieldTarget,
        fieldName: string | null,
    ): Promise<ImportFieldMapOverride> {
        const portalId = await this.portalId(domain);
        const value = editImportFieldMapSetting(
            await this.raw(domain),
            target,
            fieldName,
        );
        await this.appSettings.save(portalId, EnumPortalAppCode.kpiSales, {
            // Пустая карта — снять ключ с портала (снова «не задано»).
            dataImportFieldMap: value || null,
        });
        return parseImportFieldMapSetting(value).override;
    }

    private async raw(domain: string): Promise<string> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return settings.dataImportFieldMap;
    }

    private async portalId(domain: string): Promise<number> {
        const portal = await this.portals.getPortalByDomain(domain);
        const id = Number(portal?.id);
        if (!portal || !Number.isInteger(id) || id <= 0) {
            throw new NotFoundException(`Портал ${domain} не найден`);
        }
        return id;
    }
}
