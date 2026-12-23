import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    isReportTaskStoreEnabled,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
    resolveReportTaskStoreMode,
    resolveReportTaskStoreRefreshIntervalMin,
    type ReportTaskStoreMode,
} from '@lib/portal-lib/store/app-settings';

/** Коды ключей в сыром JSON портала — из схемы, не строками руками. */
const SCHEMA = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
const MODE_CODE = SCHEMA.reportTaskStoreMode.code;
const INTERVAL_CODE = SCHEMA.reportTaskStoreRefreshIntervalMin.code;

/** Настройки хранилища задач портала. */
export interface KpiTaskStoreSettings {
    mode: ReportTaskStoreMode;
    /** Интервал дочитки в рабочее время и за час до начала, мин. */
    refreshIntervalMin: number;
}

/** Портал, у которого задачи загружаются (режим не off), с его настройками. */
export interface KpiTaskStorePortalSettings extends KpiTaskStoreSettings {
    domain: string;
}

/**
 * Настройки хранилища задач (kpi-sales `report_task_store_*`): у одного
 * портала — через кэш настроек (потребители, админка), по всем порталам —
 * сырые строки (`listByAppCode`, без кэша; расписание). Мусор — значения по
 * умолчанию. Без bitrix-состояния.
 */
@Injectable()
export class KpiTaskStoreSettingsReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async forDomain(domain: string): Promise<KpiTaskStoreSettings> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return {
            mode: resolveReportTaskStoreMode(values.reportTaskStoreMode),
            refreshIntervalMin: resolveReportTaskStoreRefreshIntervalMin(
                values.reportTaskStoreRefreshIntervalMin,
            ),
        };
    }

    /** Порталы, где задачи загружаются (режим shadow или on). */
    async enabledPortals(): Promise<KpiTaskStorePortalSettings[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records.flatMap(record => {
            const mode = resolveReportTaskStoreMode(record.settings[MODE_CODE]);
            if (!isReportTaskStoreEnabled(mode)) return [];
            return [
                {
                    domain: record.domain,
                    mode,
                    refreshIntervalMin:
                        resolveReportTaskStoreRefreshIntervalMin(
                            record.settings[INTERVAL_CODE],
                        ),
                },
            ];
        });
    }
}
