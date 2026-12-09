import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';

/**
 * Включены ли на портале показатели «К исполнению» (ключ
 * `report_view_due_enabled` схемы kpi-sales). Читают контроллер отчёта
 * (ключ кэша и задача воркера) и снимок публичной ссылки; настройки
 * кэширует сам PortalAppSettingsService. Без bitrix-состояния.
 */
@Injectable()
export class ReportDueSettingsReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async isEnabled(domain: string): Promise<boolean> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return values.reportViewDueEnabled === true;
    }
}
