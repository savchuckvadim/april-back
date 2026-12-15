import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';

/** Код настройки в JSON портала — из схемы, не строкой руками. */
export const PLANS_BY_DAY_SETTING_CODE =
    PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales].reportPlansByDay
        .code;

/**
 * Включены ли на портале планы по дням (kpi-sales `report_plans_by_day`,
 * по умолчанию выключено). Только настоящее «да» включает. Настройки
 * кэширует сам PortalAppSettingsService. Без bitrix-состояния.
 */
@Injectable()
export class PlansByDayReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async enabled(domain: string): Promise<boolean> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return values.reportPlansByDay === true;
    }

    /** Домены порталов, где планы по дням включены (ночное зеркало). */
    async enabledDomains(): Promise<string[]> {
        const records = await this.appSettings.listByAppCode(
            EnumPortalAppCode.kpiSales,
        );
        return records
            .filter(
                record => record.settings[PLANS_BY_DAY_SETTING_CODE] === true,
            )
            .map(record => record.domain);
    }
}
