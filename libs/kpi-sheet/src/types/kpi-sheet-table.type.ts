/**
 * Что пишется на лист: колонки (код + подпись) и строки «день × сотрудник».
 * Состав колонок и числа собирает приложение (kpi-report-sales), раскладку
 * по листу и запись — библиотека. Постоянные колонки (ключ, «Дата»,
 * «Менеджер») в `columns` не входят — их добавляет запись.
 */

/**
 * Значение нашей ячейки: число или текст; '' — значения нет (ячейка
 * очищается, например план не задан); null — данных нет (источник не
 * готов, снимка не было): у существующей строки ячейка НЕ трогается, у
 * новой — пустая.
 */
export type KpiSheetCell = number | string | null;

/** Колонка листа: код (строка 2, по нему сопоставление) и подпись (строка 1). */
export interface KpiSheetColumn {
    code: string;
    title: string;
}

/** Строка «день × сотрудник». */
export interface KpiSheetRow {
    /** День YYYY-MM-DD (местный день портала). */
    day: string;
    userId: number;
    /** Подпись колонки «Менеджер». */
    userName: string;
    /** Код колонки → значение; кода нет — null (не трогать). */
    cells: ReadonlyMap<string, KpiSheetCell>;
}

/** Таблица одной записи. */
export interface KpiSheetTable {
    columns: readonly KpiSheetColumn[];
    rows: readonly KpiSheetRow[];
}

/** Сколько строк дня обновлено и дописано. */
export interface KpiSheetDayWriteCounts {
    updated: number;
    appended: number;
}

/** Итог записи таблицы на лист. */
export interface KpiSheetWriteSummary {
    /** Лист создан этой записью. */
    tabCreated: boolean;
    /** Строк обновлено (ключ уже был) и дописано. */
    updated: number;
    appended: number;
    /** Строк удалено: наши строки переписанных дней, которых нет в наборе. */
    removed: number;
    /** Новых колонок справа (новые коды). */
    columnsAdded: number;
    /** По дням. */
    byDay: ReadonlyMap<string, KpiSheetDayWriteCounts>;
    /** Запросов к Google и шли ли через прокси. */
    requests: number;
    viaProxy: boolean;
    ms: number;
}
