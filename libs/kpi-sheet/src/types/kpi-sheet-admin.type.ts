/**
 * Ответы ручек админки записи в Google-таблицу (admin/kpi-sheet/*):
 * доменные типы, DTO их повторяют (`implements`).
 */
import type {
    KpiDaySheetWriteMark,
    KpiDayViewStatus,
} from '@lib/kpi-day-store';
import type { KpiSheetErrorCode } from '../constants/kpi-sheet-messages.const';

/** Разобранные настройки портала. */
export interface KpiSheetSettingsView {
    enabled: boolean;
    /** Что лежит в настройке ссылки как есть. */
    spreadsheetRaw: string;
    /** ID из ссылки; не задано или мусор — null. */
    spreadsheetId: string | null;
    /** Ссылка на файл по ID; нет ID — null. */
    spreadsheetUrl: string | null;
    tabName: string;
    todayHourly: boolean;
    backfillDays: number;
}

/** Ключ служебной учётной записи и маршрут к Google. */
export interface KpiSheetAccountView {
    /** Файл ключа на сервере есть. */
    keyPresent: boolean;
    /** Адрес, которому клиент выдаёт права «Редактор»; ключа нет — null. */
    serviceAccountEmail: string | null;
    /** Ключ есть, но не читается — текст; иначе null. */
    keyProblem: string | null;
    /** Запросы к Google пойдут через исходящий прокси. */
    viaProxy: boolean;
}

/** День записи. */
export interface KpiSheetDayStatus {
    day: string;
    status: KpiDayViewStatus;
    /** Строк дня на текущем листе (после последней удачной записи). */
    rowsCount: number;
    /** Последняя удачная запись (ISO); удачной не было — null. */
    syncedAt: string | null;
    /** Последняя попытка записи (ISO), удачная или нет; не писался — null. */
    attemptedAt: string | null;
    error: string | null;
    /** Пометка (записан в другой файл или лист); нет — null. */
    note: string | null;
    /** Итог последней удачной записи (куда, обновлено, дописано, мс, запросы); нет — null. */
    write: KpiDaySheetWriteMark | null;
}

/** Сводка дней. */
export interface KpiSheetStatusSummary {
    ok: number;
    error: number;
    missing: number;
    /** Строк на листе за дни периода. */
    rows: number;
}

/** GET admin/kpi-sheet/status. */
export interface KpiSheetStatus extends KpiSheetAccountView {
    domain: string;
    from: string;
    to: string;
    settings: KpiSheetSettingsView;
    /** Наполняется ли хранилище показателей (числа — только оттуда). */
    storeEnabled: boolean;
    plansByDay: boolean;
    summary: KpiSheetStatusSummary;
    days: KpiSheetDayStatus[];
}

/** Неустранённая ошибка дня: последняя попытка записи дня не прошла. */
export interface KpiSheetLastError {
    day: string;
    /** Когда пробовали (ISO). */
    at: string | null;
    error: string;
}

/** Строка общего списка порталов с таблицами. */
export interface KpiSheetPortalItem {
    portalId: number;
    domain: string;
    enabled: boolean;
    spreadsheetId: string | null;
    spreadsheetUrl: string | null;
    tabName: string;
    todayHourly: boolean;
    /** Последний записанный день; не писали — null. */
    lastWrittenDay: string | null;
    /** Когда он записан (ISO); не писали — null. */
    lastWrittenAt: string | null;
    /** Пометка к нему (записан в другой файл или лист); нет — null. */
    lastWrittenNote: string | null;
    /**
     * Дней с неустранённой ошибкой за последние 31 день (последняя попытка
     * дня не прошла); удачная запись ДРУГОГО дня их не гасит.
     */
    errorDays: number;
    /** Самая свежая из них (по времени попытки); нет — null. */
    lastError: KpiSheetLastError | null;
}

/** GET admin/kpi-sheet/list. */
export interface KpiSheetPortalList extends KpiSheetAccountView {
    portals: KpiSheetPortalItem[];
}

/** POST admin/kpi-sheet/check. */
export interface KpiSheetCheckResult {
    domain: string;
    /** Файл открыт, наш лист есть (или создан), пробная запись прошла. */
    ok: boolean;
    /** Код причины отказа; всё хорошо — null. */
    errorCode: KpiSheetErrorCode | null;
    /** Итог словами. */
    message: string;
    spreadsheetId: string | null;
    fileTitle: string | null;
    tabName: string;
    /** Наш лист уже был до проверки. */
    tabExisted: boolean;
    /** Наш лист создан проверкой. */
    tabCreated: boolean;
    /** Свой лист без метки принят как наш — метка поставлена. */
    tabAdopted: boolean;
    /** Пробная запись в служебную ячейку прошла (права «Редактор»). */
    probeWritten: boolean;
    serviceAccountEmail: string | null;
    viaProxy: boolean;
    ms: number;
    requests: number;
    /** Предупреждения по настройкам портала. */
    notes: string[];
}

/** Чем кончилась постановка записи. */
export const KPI_SHEET_WRITE_STATUS = {
    queued: 'queued',
    alreadyRunning: 'already-running',
    notConfigured: 'not-configured',
} as const;
export type KpiSheetWriteStatus =
    (typeof KPI_SHEET_WRITE_STATUS)[keyof typeof KPI_SHEET_WRITE_STATUS];
export const KPI_SHEET_WRITE_STATUSES: readonly KpiSheetWriteStatus[] =
    Object.values(KPI_SHEET_WRITE_STATUS);

/** POST admin/kpi-sheet/write. */
export interface KpiSheetWriteResult {
    domain: string;
    status: KpiSheetWriteStatus;
    /** Дни записи; не заданы — окно ночной записи (null). */
    from: string | null;
    to: string | null;
    jobId: string | null;
    message: string;
    notes: string[];
}
