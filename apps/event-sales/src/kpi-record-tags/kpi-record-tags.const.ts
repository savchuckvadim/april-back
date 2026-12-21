/**
 * «Изменить признаки» (решение владельца 21.12.2026): исправить признаки
 * события и источник продажи уже отправленного отчёта — правкой записи
 * «ОП KPI» и её пары в «ОП История» (и копий уникальных презентаций).
 * Менеджер — свои записи 3 дня от создания, руководитель над сотрудником и
 * суперпользователь — всегда.
 */

/** Окно правки своих записей менеджером: 72 часа от создания записи. */
export const KPI_RECORD_TAGS_SELF_WINDOW_MS = 72 * 60 * 60 * 1000;

/** Из какого списка открыта правка: строка «Истории» или запись KPI. */
export const KPI_RECORD_LIST = {
    history: 'history',
    kpi: 'kpi',
} as const;
export type KpiRecordList =
    (typeof KPI_RECORD_LIST)[keyof typeof KPI_RECORD_LIST];
export const KPI_RECORD_LISTS: readonly KpiRecordList[] =
    Object.values(KPI_RECORD_LIST);

/** Кто правит: сам сотрудник, его руководитель, суперпользователь. */
export const KPI_RECORD_TAGS_ROLE = {
    self: 'self',
    head: 'head',
    superuser: 'superuser',
} as const;
export type KpiRecordTagsRole =
    (typeof KPI_RECORD_TAGS_ROLE)[keyof typeof KPI_RECORD_TAGS_ROLE];
export const KPI_RECORD_TAGS_ROLES: readonly KpiRecordTagsRole[] =
    Object.values(KPI_RECORD_TAGS_ROLE);

/** Почему правка закрыта. */
export const KPI_RECORD_TAGS_DENIAL = {
    /** Своя запись старше окна. */
    selfExpired: 'selfExpired',
    /** Запись другого сотрудника, не подчинённого. */
    foreign: 'foreign',
    /** Права проверить не удалось (структура, суперпользователь). */
    unavailable: 'unavailable',
} as const;
export type KpiRecordTagsDenial =
    (typeof KPI_RECORD_TAGS_DENIAL)[keyof typeof KPI_RECORD_TAGS_DENIAL];

/** Чем закрыта правка — по нему ручка сохранения выбирает ответ. */
export const KPI_RECORD_TAGS_BLOCK = {
    /** Нет права (403). */
    access: 'access',
    /** Запись не та: план, копия уникальной (400). */
    record: 'record',
    /** Записи KPI события нет (404). */
    missing: 'missing',
    /** На портале нет поля «Признаки события» (422). */
    config: 'config',
} as const;
export type KpiRecordTagsBlockKind =
    (typeof KPI_RECORD_TAGS_BLOCK)[keyof typeof KPI_RECORD_TAGS_BLOCK];

/**
 * Вид варианта правки: источник продажи (у финала «Продажа» — признаки с
 * типом `sale`, выбор множественный) или обычный признак (null).
 */
export const KPI_RECORD_TAG_OPTION_GROUP = {
    saleSource: 'sale_source',
} as const;
export type KpiRecordTagOptionGroup =
    (typeof KPI_RECORD_TAG_OPTION_GROUP)[keyof typeof KPI_RECORD_TAG_OPTION_GROUP];
export const KPI_RECORD_TAG_OPTION_GROUPS: readonly KpiRecordTagOptionGroup[] =
    Object.values(KPI_RECORD_TAG_OPTION_GROUP);

/**
 * Поле сделки «Источник продажи» после правки: не нужно (у записи нет
 * источников ни до, ни после; поля нет), уже то же, записано, сделку не
 * определить однозначно, сбой записи.
 */
export const KPI_RECORD_DEAL_SYNC = {
    skipped: 'skipped',
    same: 'same',
    written: 'written',
    ambiguous: 'ambiguous',
    failed: 'failed',
} as const;
export type KpiRecordDealSync =
    (typeof KPI_RECORD_DEAL_SYNC)[keyof typeof KPI_RECORD_DEAL_SYNC];

/** Журнал правок: центральный кэш, ключ — id записи KPI. */
export const KPI_RECORD_TAGS_JOURNAL = {
    app: 'kpi-record-tags',
    ttlSeconds: 400 * 24 * 60 * 60,
    /** Сколько последних правок одной записи хранить. */
    maxEntries: 50,
} as const;

/** Метка строк журнала приложения (Grafana). */
export const KPI_RECORD_TAGS_LOG_TAG = '[kpi-tags-edit]';

/** Тексты для людей — без кодов. */
export const KPI_RECORD_TAGS_TEXT = {
    selfExpired:
        'Срок правки своей записи — 3 дня после отчёта. Попросите руководителя.',
    foreign:
        'Это запись другого сотрудника — изменить её может его руководитель.',
    unavailable: 'Не удалось проверить права — повторите позже.',
    notFound: 'Запись не найдена — возможно, её удалили.',
    noKpiPair:
        'Не нашлась запись KPI этого события — признаки изменить нельзя.',
    notDone: 'Признаки меняются только у состоявшихся событий, не у планов.',
    uniqCopy:
        'Это копия записи о презентации — измените исходную запись ' +
        '«Презентация состоялась».',
    noTagsField:
        'В списке KPI нет поля «Признаки события» — его нужно установить ' +
        'в админке, раздел «Списки (KPI)».',
    conflict: 'Признаки только что изменили — откройте запись заново.',
    busy: 'Запись сейчас обновляется — повторите через минуту.',
    sourceRequired:
        'Нельзя снять последний источник продажи: по настройке портала он ' +
        'обязателен.',
    readFailed:
        'Не удалось прочитать запись в Битриксе — ничего не изменено, ' +
        'повторите позже.',
    lockLost:
        'Строку сейчас пишут — сохранение остановлено, повторите через минуту.',
    dealNotSynced: 'Источник продажи в сделке не обновлён — сохраните ещё раз.',
    dealAmbiguous:
        'Источник продажи в сделке не обновлён: не удалось однозначно ' +
        'определить сделку продажи',
    kpiNotWritten:
        'Битрикс не принял запись KPI — ничего не изменено, повторите.',
    partial:
        'Запись KPI исправлена, но не все связанные строки — сохраните ещё раз.',
    closedMonth: (month: string): string =>
        `В отчёте за ${month} изменение будет видно после «Пересчитать».`,
} as const;
