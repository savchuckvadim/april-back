import { ReportGetFiltersDto } from './kpi-report-request.dto';
import { GetCallingStatisticFiltersDto } from './calling-statistic.dto';
import type { ReportViewOptions } from '../lib/report-view-options';

/**
 * Контракты «контроллер → воркер» (валидаторы не нужны — данные не с фронта).
 *
 * filters кладутся УЖЕ НОРМАЛИЗОВАННЫМИ (даты YYYY-MM-DD включительно):
 * воркер детерминирован между ретраями и не зависит от формата исходного
 * запроса. resultKey/requestKey посчитаны контроллером — воркер пишет
 * результат/ошибку ровно в тот ключ, который опрашивает поллинг.
 */
/**
 * Флаги вида отчёта (ReportViewOptions: «К исполнению», звонки по решению
 * отдельно) прочитаны контроллером из настроек портала — ключ результата
 * уже учитывает их; воркер считает ровно этот вариант. Нет флага — выключен.
 */
export interface ReportKpiJob extends ReportViewOptions {
    domain: string;
    filters: ReportGetFiltersDto;
    socketId?: string;
    requestKey: string;
    resultKey: string;
    /** «Пересчитать»: в режиме хранилища `on` — перечитать дни периода. */
    forceRefresh?: boolean;
    /** Режим хранилища `on` на момент постановки (ключ кэша — по нему). */
    dayStore?: boolean;
    /**
     * Планы по дням включены (report_plans_by_day) на момент постановки:
     * воркер кладёт готовые планы периода в WS-событие. Нет — выключены.
     */
    plansByDay?: boolean;
    /**
     * Клиент задачи показывает промежуточные ответы: задача пишет конверт
     * `partial` и шлёт `kpi-report:partial` (нет — только итог).
     */
    progressive?: boolean;
}

export interface CallingStatisticJob {
    domain: string;
    filters: GetCallingStatisticFiltersDto;
    socketId?: string;
    requestKey: string;
    resultKey: string;
    /** «Пересчитать»: в режиме хранилища `on` — перечитать дни периода. */
    forceRefresh?: boolean;
    /** Режим хранилища `on` на момент постановки (ключ кэша — по нему). */
    dayStore?: boolean;
}
