/**
 * Тексты для админки и состояния дней: почему запись в таблицу не прошла —
 * по коду причины транспорта (`GOOGLE_SHEETS_ERROR`) и по своим причинам
 * записи. Русские, без кодов в тексте; код уходит рядом отдельным полем.
 */
import {
    GOOGLE_SHEETS_ERROR,
    isGoogleSheetsError,
    type GoogleSheetsErrorCode,
} from '@lib/google-sheets';

/** Свои причины записи (не транспорт). */
export const KPI_SHEET_ERROR = {
    /** Ссылка на таблицу не задана или не разбирается. */
    notConfigured: 'not_configured',
    /** Раскладка листа не наша или сломана (что именно — `KPI_SHEET_LAYOUT_TEXT`). */
    layoutBroken: 'layout_broken',
    /** Лист помечен другим порталом. */
    otherPortal: 'other_portal',
    /** День не готов в хранилище показателей. */
    dayNotReady: 'day_not_ready',
    /** Дочитка хранилища не удалась — числам дней не верим. */
    topUpFailed: 'store_top_up_failed',
    /** Портал занят (другая запись листа, перечитка хранилища) после повторов. */
    portalBusy: 'portal_busy',
    /** Хранилище показателей по дням выключено. */
    storeOff: 'store_off',
    /** Прочий сбой. */
    unknown: 'unknown',
} as const;
export type KpiSheetOwnErrorCode =
    (typeof KPI_SHEET_ERROR)[keyof typeof KPI_SHEET_ERROR];

/** Любая причина записи. */
export type KpiSheetErrorCode = GoogleSheetsErrorCode | KpiSheetOwnErrorCode;
export const KPI_SHEET_ERROR_CODES: readonly KpiSheetErrorCode[] = [
    ...Object.values(GOOGLE_SHEETS_ERROR),
    ...Object.values(KPI_SHEET_ERROR),
];

const KEY_PATH = 'keys/google-sheets.json';

/** Что не так с раскладкой листа — тексты для админки (код — layout_broken). */
export const KPI_SHEET_LAYOUT_TEXT = {
    shifted:
        'Служебная колонка ключей нашего листа сдвинута — верните её первой колонкой (A) или удалите наш лист: он создастся заново.',
    foreignTab:
        'Лист с таким названием уже есть и он не наш — укажите другое название листа.',
    headerErased:
        'Шапку листа стёрли — верните её (Ctrl+Z) или очистите лист целиком.',
    detachedRows:
        'Строки листа перемешаны: скрытые ключи в колонке A не совпадают с датами. Отсортируйте лист целиком (вместе со скрытой колонкой A) или очистите лист — запись остановлена, чтобы не записать цифры не в те строки.',
} as const;

/** Пометки дней и порталов в статусе записи (админка). */
export const KPI_SHEET_STATUS_NOTE = {
    otherTarget:
        'Не записан в текущую таблицу: день записан в другой файл или лист. Запишите его заново кнопкой «Записать сейчас».',
} as const;

/** Текст причины; `serviceEmail` — адрес, которому выдают права. */
export function kpiSheetErrorText(
    code: KpiSheetErrorCode,
    serviceEmail: string | null,
): string {
    const who = serviceEmail ?? 'служебной учётной записи April';
    switch (code) {
        case GOOGLE_SHEETS_ERROR.keyMissing:
            return `Ключа Google на сервере нет — положите файл ${KEY_PATH} (прод, зеркало, узлы HA).`;
        case GOOGLE_SHEETS_ERROR.keyInvalid:
            return `Ключ Google на сервере повреждён — замените файл ${KEY_PATH}.`;
        case GOOGLE_SHEETS_ERROR.auth:
            return 'Google не выдал доступ по ключу: ключ отозван, учётная запись отключена или часы сервера расходятся.';
        case GOOGLE_SHEETS_ERROR.forbidden:
            return `Нет доступа к файлу: дайте адресу ${who} права «Редактор» (с правами «Читатель» запись не пройдёт).`;
        case GOOGLE_SHEETS_ERROR.apiDisabled:
            return 'В проекте Google не включён Google Sheets API — включите его в консоли Google Cloud.';
        case GOOGLE_SHEETS_ERROR.notFound:
            return 'Таблица не найдена: ссылка неверна или файл удалён.';
        case GOOGLE_SHEETS_ERROR.badRequest:
            return 'Google отклонил запрос (лист, диапазон или размер сетки) — подробности в журнале.';
        case GOOGLE_SHEETS_ERROR.rateLimited:
            return 'Google ограничил частоту запросов — запись повторится позже.';
        case GOOGLE_SHEETS_ERROR.server:
            return 'Google временно недоступен (сбой на его стороне) — запись повторится позже.';
        case GOOGLE_SHEETS_ERROR.network:
            return 'Нет связи с Google (таймаут или обрыв) — проверьте выход с сервера или исходящий прокси.';
        case GOOGLE_SHEETS_ERROR.badResponse:
            return 'Google ответил не по форме (похоже на сбой исходящего прокси или сети) — запись не сделана, повторится позже.';
        case KPI_SHEET_ERROR.notConfigured:
            return 'Таблица не задана: укажите ссылку в настройке «Google-таблица: ссылка на файл клиента».';
        case KPI_SHEET_ERROR.layoutBroken:
            return KPI_SHEET_LAYOUT_TEXT.shifted;
        case KPI_SHEET_ERROR.otherPortal:
            return 'Этот лист пишет другой портал — укажите для этого портала другой лист или другую таблицу.';
        case KPI_SHEET_ERROR.dayNotReady:
            return 'День ещё не загружен в хранилище показателей — запись повторится следующей ночью.';
        case KPI_SHEET_ERROR.topUpFailed:
            return 'Дочитка хранилища показателей не удалась — числам дня не верим, строки дня на листе не тронуты.';
        case KPI_SHEET_ERROR.portalBusy:
            return 'Портал занят (идёт другая запись в этот лист или перечитка хранилища).';
        case KPI_SHEET_ERROR.storeOff:
            return 'Хранилище показателей по дням у портала выключено — числа для таблицы брать неоткуда.';
        case KPI_SHEET_ERROR.unknown:
            return 'Запись не удалась — подробности в журнале воркера.';
    }
}

/** Ошибка своей причины (раскладка листа, данные дня). */
export class KpiSheetError extends Error {
    constructor(
        readonly code: KpiSheetOwnErrorCode,
        message: string,
        /** Свой текст для админки (иначе — по коду). */
        readonly adminText: string | null = null,
    ) {
        super(message);
        this.name = 'KpiSheetError';
    }
}

/** Текст для админки по ошибке записи: свой текст ошибки или по коду. */
export function kpiSheetErrorMessage(
    error: unknown,
    serviceEmail: string | null,
): string {
    if (error instanceof KpiSheetError && error.adminText) {
        return error.adminText;
    }
    return kpiSheetErrorText(kpiSheetErrorCodeOf(error), serviceEmail);
}

/** Код причины любой ошибки записи. */
export function kpiSheetErrorCodeOf(error: unknown): KpiSheetErrorCode {
    if (isGoogleSheetsError(error)) return error.code;
    if (error instanceof KpiSheetError) return error.code;
    return KPI_SHEET_ERROR.unknown;
}
