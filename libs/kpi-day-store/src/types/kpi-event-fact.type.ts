/**
 * Строка хранилища — копия записи списка «ОП KPI» (таблица kpi_event_facts).
 *
 * Время — МЕСТНОЕ время портала как есть (`YYYY-MM-DD HH:mm:ss`), без
 * пересчёта поясов: в нём пишет запись менеджер и по нему фильтрует отчёт.
 * Коды пунктов (тип, действие, статусы) — СЫРЫЕ коды слепка портала, без
 * снятия префикса списка, те же, что у пунктов старого отчёта; пункт,
 * которого не было в слепке, — `#<bitrixId>` (сводится при счёте). Ключ
 * записи — портал + id элемента (`elementId`).
 * Текстов записи (название, комментарий, NAME) в хранилище нет — только
 * даты, коды и номера.
 */
export interface KpiEventFactInput {
    /** id элемента списка в Битриксе. */
    elementId: number;
    /** Местное время события `YYYY-MM-DD HH:mm:ss`. */
    eventAt: string;
    /** День события `YYYY-MM-DD` (часть eventAt). */
    eventDay: string;
    /** Час события 0–23 (часть eventAt). */
    eventHour: number;
    /** Дата следующей коммуникации `YYYY-MM-DD HH:mm:ss`; нет — null. */
    planAt: string | null;
    planDay: string | null;
    responsibleId: number | null;
    /** Код типа события; запись без типа — пустая строка. */
    eventType: string;
    /** Код действия; запись без действия — пустая строка. */
    eventAction: string;
    workStatus: string | null;
    resultStatus: string | null;
    noresultReason: string | null;
    failReason: string | null;
    /** Код «Тип клиента» на момент события. */
    clientType: string | null;
    /** Коды признаков события. */
    tags: string[];
    companyId: number | null;
    dealId: number | null;
    leadId: number | null;
    contactId: number | null;
}

/** Строка хранилища для счёта отчёта: только то, по чему считают колонки. */
export interface KpiEventFactRecord {
    elementId: number;
    /**
     * Местное время события `YYYY-MM-DD HH:mm:ss` — порядок записей одного
     * клиента (последняя запись решает корзину «Взято в работу»).
     */
    eventAt: string;
    /** День события `YYYY-MM-DD`. */
    eventDay: string;
    /** День следующей коммуникации `YYYY-MM-DD`; нет — null. */
    planDay: string | null;
    responsibleId: number | null;
    eventType: string;
    eventAction: string;
    clientType: string | null;
    tags: string[];
    /**
     * Привязки записи (первые по типу): по ним колонки автоматических
     * признаков считают различных клиентов и сделки.
     */
    companyId: number | null;
    leadId: number | null;
    dealId: number | null;
}

/**
 * Итог записи дня по разнице: в базу уходят только новые, изменившиеся и
 * пропавшие строки, неизменённые не трогаются.
 */
export interface KpiDayWriteResult {
    /** Новые элементы дня. */
    inserted: number;
    /** Изменившиеся строки (в т. ч. переехавшие с другого дня). */
    updated: number;
    /** Строки дня, которых больше нет в Битриксе. */
    deleted: number;
    /** Строки без изменений — не записывались. */
    unchanged: number;
    /** Повторы одного элемента в выгрузке — взят последний. */
    duplicates: number;
    /**
     * Дни, у которых поменялся состав строк: дни новых и изменившихся строк,
     * дни, откуда строки переехали, и записываемый день при удалениях
     * (YYYY-MM-DD, по возрастанию) — им пересчитывается rowsCount.
     */
    changedDays: string[];
}
