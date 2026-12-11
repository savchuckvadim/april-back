import { Injectable, Logger } from '@nestjs/common';
import { parseImportFieldMapSetting } from '@lib/data-import';
import { parseInnLegacyFieldNames } from '@lib/portal-lib/pbx-inn/lib/inn-fields';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    DATA_IMPORT_MAX_ROWS,
    DATA_IMPORT_SETTING_LIMITS,
} from '../constants/data-import.const';

/** Настройки загрузки портала, поджатые к допустимым границам. */
export interface DataImportSettings {
    batchSize: number;
    pauseMs: number;
    maxParallel: number;
    maxRows: number;
}

const clamp = (
    value: unknown,
    limits: { min: number; max: number },
    fallback: number,
): number => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(limits.max, Math.max(limits.min, Math.floor(number)));
};

/** Значения настроек → допустимые числа (вписать могли что угодно). */
export function normalizeDataImportSettings(raw: {
    dataImportBatchSize: unknown;
    dataImportBatchPauseMs: unknown;
    dataImportMaxParallel: unknown;
    dataImportMaxRows: unknown;
}): DataImportSettings {
    const limits = DATA_IMPORT_SETTING_LIMITS;
    return {
        batchSize: clamp(raw.dataImportBatchSize, limits.batchSize, 50),
        pauseMs: clamp(raw.dataImportBatchPauseMs, limits.pauseMs, 3000),
        maxParallel: clamp(raw.dataImportMaxParallel, limits.maxParallel, 3),
        maxRows: clamp(
            raw.dataImportMaxRows,
            limits.maxRows,
            DATA_IMPORT_MAX_ROWS,
        ),
    };
}

/**
 * Настройки «Загрузки данных» портала (kpi-sales `data_import_*`) и старые
 * поля ИНН компании (event-sales `inn_legacy_fields_company`) — их тоже
 * смотрит проверка дублей. Сервис без bitrix-состояния.
 */
@Injectable()
export class DataImportSettingsResolver {
    private readonly logger = new Logger(DataImportSettingsResolver.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async resolve(domain: string): Promise<DataImportSettings> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return normalizeDataImportSettings(settings);
    }

    /**
     * Переопределения карты полей портала (data_import_field_map): битый
     * JSON и чужие ключи — предупреждения, не падение.
     */
    async fieldMapOverride(
        domain: string,
    ): Promise<ReturnType<typeof parseImportFieldMapSetting>> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return parseImportFieldMapSetting(settings.dataImportFieldMap);
    }

    /** Старые поля ИНН компании; настройки недоступны — без них. */
    async legacyCompanyInnFields(domain: string): Promise<string[]> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return parseInnLegacyFieldNames(settings.innLegacyFieldsCompany);
        } catch (error) {
            this.logger.warn(
                `${domain}: старые поля ИНН не прочитаны — проверка без них: ${(error as Error).message}`,
            );
            return [];
        }
    }
}
