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
// «Пересчитать» без двойного расчёта (постановка, отметка, защита задачи) —
// общее с дневным дайджестом (та же очередь SALES_KPI_REPORT).
export { ReportJobScheduler } from './services/report-job.scheduler';
export { ReportRecountMarkService } from './cache/report-recount-mark.service';
export { ReportRecountGuard } from './queue/report-recount.guard';
// «Готово» всем вкладкам: сокеты, ждущие ключ результата (Redis), — общее
// с дневным дайджестом.
export { ReportWaitersNotifier } from './services/report-waiters.notifier';
export type { ReportWaitKey } from './services/report-waiters.store';
export { reportWaitKeyOf } from './lib/report-wait-key.util';
export {
    buildReportUsersKey,
    buildKpiReportResultKey,
    buildReportRequestKey,
} from './cache/report-cache-key.util';
export type { ReportGetFiltersDto } from './dto/kpi-report-request.dto';
// Настройки вида отчёта, меняющие состав колонок («К исполнению», звонки
// по решению отдельно), — читают контроллер отчёта, снимок публичной ссылки
// и каталог показателей «Настроек отчёта».
export { ReportViewSettingsReader } from './services/report-view-settings.reader';
export { EventTagTitlesReader } from './services/event-tag-titles.reader';
export {
    resolveReportViewOptions,
    reportViewOptionsFromSettings,
} from './lib/report-view-options';
export type {
    ReportTagTitles,
    ReportViewFlags,
    ReportViewOptions,
    ResolvedReportViewOptions,
} from './lib/report-view-options';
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
export {
    CALL_EVENT_TYPE_CODES,
    DECISION_CALL_INNER_CODES,
} from './services/action.service';
export { REPORT_DUE_INNER_CODES } from './lib/report-due.util';
// Колонки автоматических признаков («Взято в работу», «На решение»).
export {
    REPORT_TAG_INDICATORS,
    tagIndicatorInnerCodes,
} from './lib/report-tag-indicators.util';
export {
    isLowerBetterKpiCode,
    REPORT_LOWER_IS_BETTER_CODES,
    REPORT_TASKS_OVERDUE_COLUMN,
} from './lib/report-extra-columns.util';
// Читатель задач группы обзвона — для задач дня дайджеста (несколько
// выборок одним проходом, свой select); счётчик задач по сотрудникам (total
// одной командой) — для «просрочено сейчас» дайджеста.
export { KpiTasksReader } from './use-cases/kpi-tasks.reader';
export { KpiTasksCounter } from './use-cases/kpi-tasks.counter';
export type {
    KpiTasksBitrix,
    KpiTasksRange,
    KpiTasksRawResult,
} from './use-cases/kpi-tasks.reader';
export {
    REPORT_TASK_CLOSED_STATUSES,
    REPORT_TASK_SELECT,
    reportTaskRowOf,
} from './lib/report-tasks-overdue.util';
