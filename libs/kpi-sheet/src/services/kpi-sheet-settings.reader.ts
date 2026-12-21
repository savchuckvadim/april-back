import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    isReportDayStoreEnabled,
    isReportSheetActive,
    isReportSheetConfigured,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
    resolveReportDayStoreMode,
    resolveReportSheetSettings,
    type ReportSheetSettings,
} from '@lib/portal-lib/store/app-settings';

/** Коды ключей в сыром JSON портала — из схемы, не строками руками. */
const SCHEMA = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
const CODES = {
    enabled: SCHEMA.reportSheetEnabled.code,
    spreadsheet: SCHEMA.reportSheetSpreadsheet.code,
    tabName: SCHEMA.reportSheetTab.code,
    todayHourly: SCHEMA.reportSheetTodayHourly.code,
    backfillDays: SCHEMA.reportSheetBackfillDays.code,
} as const;

/** От чего зависит запись: хранилище показателей и планы по дням. */
export interface KpiSheetDependencies {
    storeEnabled: boolean;
    plansByDay: boolean;
}

/** Портал с настройками записи в таблицу. */
export interface KpiSheetPortalSettings {
    portalId: number;
    domain: string;
    settings: ReportSheetSettings;
}

/**
 * Настройки записи в Google-таблицу (kpi-sales `report_sheet_*`): у одного
 * портала — через кэш настроек, по всем порталам — сырые строки
 * (`listByAppCode`, без кэша и значений по умолчанию; их добирает
 * `resolveReportSheetSettings`). Без bitrix-состояния.
 */
@Injectable()
export class KpiSheetSettingsReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async forDomain(domain: string): Promise<ReportSheetSettings> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return resolveReportSheetSettings({
            enabled: values.reportSheetEnabled,
            spreadsheet: values.reportSheetSpreadsheet,
            tabName: values.reportSheetTab,
            todayHourly: values.reportSheetTodayHourly,
            backfillDays: values.reportSheetBackfillDays,
        });
    }

    /**
     * Соседние настройки, от которых зависит запись: наполняется ли
     * хранилище показателей (числа берутся только оттуда) и включены ли
     * планы по дням (колонки планов).
     */
    async dependencies(domain: string): Promise<KpiSheetDependencies> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return {
            storeEnabled: isReportDayStoreEnabled(
                resolveReportDayStoreMode(values.reportDayStoreMode),
            ),
            plansByDay: values.reportPlansByDay === true,
        };
    }

    /** Порталы, у которых запись включена или таблица указана (список админки). */
    async listConfigured(): Promise<KpiSheetPortalSettings[]> {
        return (await this.listAll()).filter(item =>
            isReportSheetConfigured(item.settings),
        );
    }

    /** Порталы, у которых ночная запись идёт (включено и таблица задана). */
    async listActive(): Promise<KpiSheetPortalSettings[]> {
        return (await this.listAll()).filter(item =>
            isReportSheetActive(item.settings),
        );
    }

    private async listAll(): Promise<KpiSheetPortalSettings[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records.map(record => ({
            portalId: record.portalId,
            domain: record.domain,
            settings: resolveReportSheetSettings({
                enabled: record.settings[CODES.enabled],
                spreadsheet: record.settings[CODES.spreadsheet],
                tabName: record.settings[CODES.tabName],
                todayHourly: record.settings[CODES.todayHourly],
                backfillDays: record.settings[CODES.backfillDays],
            }),
        }));
    }
}
