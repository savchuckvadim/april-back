export { ReportModule } from './report.module';

// Публичный API фичи для соседних модулей (план AI-аналитики, 6.1):
// use-case'ы non-injectable (new + init/ctor per-domain), кэш конвертов и
// построители ключей. Кросс-импорты `../report/use-cases/*` запрещены —
// только через этот index.
export { ReportKpiUseCase } from './use-cases/kpi-report.use-case';
export type { ReportKpiOptions } from './use-cases/kpi-report.use-case';
export { CallingStatisticUseCase } from './use-cases/kpi-calling-statistic.use-case';
export { ReportResultCacheService } from './cache/report-result-cache.service';
export type { ReportResultEnvelope } from './cache/report-result-cache.service';
export {
    buildReportUsersKey,
    buildKpiReportResultKey,
    buildReportRequestKey,
} from './cache/report-cache-key.util';
export type { ReportGetFiltersDto } from './dto/kpi-report-request.dto';
// Настройка портала «К исполнению» — читают контроллер отчёта и снимок
// публичной ссылки (ключ кэша и состав колонок зависят от неё).
export { ReportDueSettingsReader } from './services/report-due-settings.reader';
// Колонки таблицы событий в порядке отчёта и бакеты звонков — для
// каталога показателей страницы «Настройки отчёта» (тот же расчёт, что у
// отчёта).
export {
    reportEventColumns,
    reportEventColumnsOfList,
} from './lib/report-actions.util';
export type {
    ReportEventColumn,
    ReportEventColumnsOptions,
} from './lib/report-actions.util';
export { CALLING_TYPES } from './types/calling-statistic.type';
// Группа типов «Звонок» — единственный источник для AI-аналитики (коды,
// слитые в call_done); коды колонок «К исполнению» — для своих названий
// страницы «Настройки отчёта».
export { CALL_EVENT_TYPE_CODES } from './services/action.service';
export { REPORT_DUE_INNER_CODES } from './lib/report-due.util';
