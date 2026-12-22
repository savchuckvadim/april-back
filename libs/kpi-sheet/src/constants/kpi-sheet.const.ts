/**
 * Наш лист в Google-таблице клиента (@lib/kpi-sheet): строка 1 — подписи,
 * строка 2 — коды колонок (служебная, скрыта), колонка A — ключ строки
 * `YYYY-MM-DD|bitrixUserId` (скрыта), дальше «Дата» и «Менеджер». Колонки
 * сопоставляются ПО КОДУ, а не по номеру. Константы раскладки, пределы и
 * журнал — здесь; строк руками в остальном коде нет.
 */

/** Постоянные колонки листа: код (строка 2) и подпись (строка 1). */
export const KPI_SHEET_FIXED_COLUMN = {
    key: { code: 'sheet:key', title: 'Ключ строки (служебная)' },
    day: { code: 'sheet:day', title: 'Дата' },
    manager: { code: 'sheet:manager', title: 'Менеджер' },
} as const;

/** Постоянные колонки по порядку: ключ — всегда первая (A). */
export const KPI_SHEET_FIXED_COLUMNS = [
    KPI_SHEET_FIXED_COLUMN.key,
    KPI_SHEET_FIXED_COLUMN.day,
    KPI_SHEET_FIXED_COLUMN.manager,
] as const;

/** Строки листа (с 1): подписи, коды, первая строка данных. */
export const KPI_SHEET_ROWS = {
    labels: 1,
    codes: 2,
    firstData: 3,
} as const;

/**
 * Метка «лист наш» (developerMetadata на листе): ключ — константа, значение
 * — домен портала, который пишет лист. Ставится при создании листа и при
 * принятии своего листа без метки; по ней, а не по названию, решается,
 * можно ли писать (ревью 21.12, writer#1, surface#1).
 */
export const KPI_SHEET_TAB_MARKER_KEY = 'april-kpi-sheet-portal';

/** Разделитель ключа строки: `2026-12-20|1234`. */
export const KPI_SHEET_KEY_SEPARATOR = '|';

/** Ключ строки «день × сотрудник». */
export const kpiSheetRowKey = (day: string, userId: number): string =>
    `${day}${KPI_SHEET_KEY_SEPARATOR}${userId}`;

/** Ключ строки целиком: `YYYY-MM-DD|id` (чужой текст в колонке не наш). */
const KPI_SHEET_ROW_KEY_PATTERN = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/;

/** Разбор ключа строки; не наш ключ (нет дня или id, мусор) — null. */
export const parseKpiSheetRowKey = (
    key: string,
): { day: string; userId: number } | null => {
    const match = KPI_SHEET_ROW_KEY_PATTERN.exec(key);
    return match ? { day: match[1], userId: Number(match[2]) } : null;
};

/** Формат колонки «Дата» (дата пишется числом-серийником Google). */
export const KPI_SHEET_DATE_FORMAT = {
    type: 'DATE',
    pattern: 'dd.mm.yyyy',
} as const;

/** Размер нового листа и сколько строк закрепить (подписи и коды). */
export const KPI_SHEET_NEW_TAB_GRID = {
    rowCount: 1_000,
    columnCount: 40,
    frozenRowCount: 2,
    /** Скрытый ключ A, «Дата» и «Менеджер» — видны при прокрутке вправо. */
    frozenColumnCount: 3,
} as const;

/** Маски полей запросов структуры листа. */
export const KPI_SHEET_FIELDS = {
    value: 'userEnteredValue',
    numberFormat: 'userEnteredFormat.numberFormat',
    wrap: 'userEnteredFormat.wrapStrategy',
    hidden: 'hiddenByUser',
} as const;

/**
 * Окно списка порталов: дни с неустранённой ошибкой записи (последняя
 * попытка дня не прошла) за столько последних дней, включая сегодня.
 */
export const KPI_SHEET_ERROR_WINDOW_DAYS = 31;

/** Предел дней одной записи «Записать сейчас». */
export const KPI_SHEET_WRITE_MAX_DAYS = 62;

/** Предел диапазона ручки состояния. */
export const KPI_SHEET_STATUS_MAX_DAYS = 400;

/** Тег строк журнала. */
export const KPI_SHEET_LOG_TAG = '[kpi-sheet]';

/** Маркер «запись портала уже ставится» в Redis (двойной клик). */
export const KPI_SHEET_ENQUEUE_MARKER_PREFIX =
    'kpi-google-sheet:enqueue-marker';
export const KPI_SHEET_ENQUEUE_MARKER_TTL_SECONDS = 60;
