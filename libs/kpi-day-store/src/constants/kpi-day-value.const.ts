/**
 * Коды значений «день × сотрудник» таблицы kpi_day_values — числа, которых
 * нет в записях списка «ОП KPI» и телефонии и которые нельзя восстановить
 * задним числом (снимки). Строк руками в остальном коде нет (pbx-typing).
 */
export const KPI_DAY_VALUE_CODE = {
    /**
     * «Просрочено на конец дня»: открытые задачи группы обзвона со сроком
     * раньше конца дня портала, у ответственного — снимок в 23:50 по
     * местному времени (запись в Google-таблицу клиента, 21.12.2026).
     */
    tasksOpenOverdueEod: 'tasks_open_overdue_eod',
} as const;
export type KpiDayValueCode =
    (typeof KPI_DAY_VALUE_CODE)[keyof typeof KPI_DAY_VALUE_CODE];
export const KPI_DAY_VALUE_CODES: readonly KpiDayValueCode[] =
    Object.values(KPI_DAY_VALUE_CODE);

/** Сколько строк значений пишется одной транзакцией. */
export const KPI_DAY_VALUE_WRITE_CHUNK = 500;
