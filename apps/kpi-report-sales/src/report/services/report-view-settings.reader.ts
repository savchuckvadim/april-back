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

/**
 * Настройки вида отчёта портала, меняющие состав колонок: «К исполнению»,
 * звонки по решению отдельно, подколонки признаков и типа клиента,
 * «Просрочено (задачи)» (схема kpi-sales). Названия признаков для
 * заголовков подколонок — из каталога признаков (`EventTagTitlesReader`),
 * только когда подколонки признаков заданы. Читают контроллер отчёта
 * (ключ кэша и задача воркера) и снимок публичной ссылки; настройки
 * кэширует сам PortalAppSettingsService. Без bitrix-состояния.
 */
@Injectable()
export class ReportViewSettingsReader {
    constructor(
        private readonly appSettings: PortalAppSettingsService,
        private readonly tagTitles: EventTagTitlesReader,
    ) {}

    async read(domain: string): Promise<ResolvedReportViewOptions> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        const view = reportViewOptionsFromSettings(values);
        if (!view.tagColumns.length) return view;
        return reportViewOptionsFromSettings(
            values,
            await this.tagTitles.read(domain),
        );
    }
}
