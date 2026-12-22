import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    isReportDayStoreEnabled,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
    REPORT_DAY_STORE_MODE,
    resolveReportDayStoreMode,
    resolveReportDayStoreTopUpIntervalMin,
    type ReportDayStoreMode,
} from '@lib/portal-lib/store/app-settings';

/** Код настройки в JSON портала — из схемы, не строкой руками. */
const MODE_CODE =
    PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales].reportDayStoreMode
        .code;

/** Код интервала дочитки по расписанию — из схемы. */
const INTERVAL_CODE =
    PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales]
        .reportDayStoreTopUpIntervalMin.code;

/** Портал в режиме `on` и как часто подтягивать его записи, мин (0 — не надо). */
export interface DayStoreTopUpSchedule {
    domain: string;
    intervalMin: number;
}

/**
 * Режим хранилища показателей по дням (настройка kpi-sales
 * `report_day_store_mode`): у одного портала — для сверки отчёта, по всем
 * порталам — ростер ночной задачи. Настройки кэширует сам
 * PortalAppSettingsService. Без bitrix-состояния.
 */
@Injectable()
export class DayStoreModeReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async mode(domain: string): Promise<ReportDayStoreMode> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return resolveReportDayStoreMode(values.reportDayStoreMode);
    }

    /** Порталы в режиме `on` с интервалом дочитки по расписанию. */
    async topUpSchedules(): Promise<DayStoreTopUpSchedule[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records
            .filter(
                record =>
                    resolveReportDayStoreMode(record.settings[MODE_CODE]) ===
                    REPORT_DAY_STORE_MODE.on,
            )
            .map(record => ({
                domain: record.domain,
                intervalMin: resolveReportDayStoreTopUpIntervalMin(
                    record.settings[INTERVAL_CODE],
                ),
            }));
    }

    /** Домены порталов, где хранилище наполняется (режим не off). */
    async enabledDomains(): Promise<string[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records
            .filter(record =>
                isReportDayStoreEnabled(
                    resolveReportDayStoreMode(record.settings[MODE_CODE]),
                ),
            )
            .map(record => record.domain);
    }
}
