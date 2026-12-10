import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    reportViewOptionsFromSettings,
    type ResolvedReportViewOptions,
} from '../lib/report-view-options';

/**
 * Настройки вида отчёта портала, меняющие состав колонок: «К исполнению»
 * (`report_view_due_enabled`) и звонки по решению отдельно
 * (`report_view_decision_calls`) схемы kpi-sales. Читают контроллер отчёта
 * (ключ кэша и задача воркера) и снимок публичной ссылки; настройки
 * кэширует сам PortalAppSettingsService. Без bitrix-состояния.
 */
@Injectable()
export class ReportViewSettingsReader {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async read(domain: string): Promise<ResolvedReportViewOptions> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return reportViewOptionsFromSettings(values);
    }
}
