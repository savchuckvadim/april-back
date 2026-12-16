import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    reportViewOptionsFromSettings,
    type ResolvedReportViewOptions,
} from '../lib/report-view-options';
import { EventTagTitlesReader } from './event-tag-titles.reader';

/** Вид отчёта и признак планов по дням — одним чтением настроек портала. */
export interface ReportSettingsForReport {
    view: ResolvedReportViewOptions;
    /** Настройка report_plans_by_day: план в ответе считает бэк. */
    plansByDay: boolean;
}

/**
 * Настройки вида отчёта портала, меняющие состав колонок: «К исполнению»,
 * звонки по решению отдельно, подколонки признаков и типа клиента,
 * «Просрочено (задачи)» (схема kpi-sales). Названия признаков для
 * заголовков подколонок — из каталога признаков (`EventTagTitlesReader`),
 * только когда подколонки признаков заданы. Читают контроллер отчёта
 * (ключ кэша и задача воркера) и снимок публичной ссылки; настройки
 * кэширует сам PortalAppSettingsService. Без bitrix-состояния.
 *
 * `readForReport` заодно отдаёт признак планов по дням из того же чтения —
 * очередь отчёта узнаёт его без лишнего запроса.
 */
@Injectable()
export class ReportViewSettingsReader {
    constructor(
        private readonly appSettings: PortalAppSettingsService,
        private readonly tagTitles: EventTagTitlesReader,
    ) {}

    async read(domain: string): Promise<ResolvedReportViewOptions> {
        return (await this.readForReport(domain)).view;
    }

    async readForReport(domain: string): Promise<ReportSettingsForReport> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        const plansByDay = values.reportPlansByDay === true;
        const view = reportViewOptionsFromSettings(values);
        if (!view.tagColumns.length) return { view, plansByDay };
        return {
            view: reportViewOptionsFromSettings(
                values,
                await this.tagTitles.read(domain),
            ),
            plansByDay,
        };
    }
}
