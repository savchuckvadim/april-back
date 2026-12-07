import type { CallReportDealFamily } from '@lib/call-lib/call-report/services/call-report-deal-family.service';

/**
 * Контекст работы с клиентом в паспорте звонка (правило разбора портала
 * client_story, 07.12.2026). Поля паспорта необязательные: без правила их
 * нет вовсе, и паспорт (в том числе из кэша Redis) читается и печатается
 * как раньше. Паспорт кэшируется JSON-ом — поля простые и сериализуемые.
 */

/** Сколько дней хронологии до звонка читается из «ОП История». */
export const CLIENT_STORY_DAYS = 60;
/** Сколько последних записей хронологии идёт в паспорт. */
export const CLIENT_STORY_LIMIT = 10;
/** Сколько записей читается из списка за одно чтение (одна страница Битрикса). */
export const CLIENT_STORY_READ_LIMIT = 50;
/** Предел комментария менеджера к записи этого звонка. */
export const CLIENT_STORY_REPORT_COMMENT_MAX = 300;
/** Предел комментария записи хронологии. */
export const CLIENT_STORY_ITEM_COMMENT_MAX = 200;
/**
 * План следующего события «записан сразу следом» за отчётом: приложение
 * пишет план на секунду позже отчёта; запас — минута.
 */
export const CLIENT_STORY_PLAN_GAP_MS = 60_000;
/** Сколько последних событий хронологии видит классификатор. */
export const CLIENT_STORY_CLASSIFY_EVENTS = 5;

/** План следующего события, записанный сразу за отчётом о звонке. */
export interface CallPassportNextPlan {
    /** Тип события (название из списка): «Звонок». */
    eventType: string | null;
    /** Название события: «кп». */
    title: string | null;
    /** Дата следующей коммуникации «ДД.ММ.ГГГГ»; нет — null. */
    date: string | null;
}

/** Запись менеджера об ЭТОМ звонке из «ОП История» (нет — «ОП KPI»). */
export interface CallPassportCallReport {
    /** Тип события (название): «Холодный звонок». */
    eventType: string | null;
    /** Действие (название): «Состоялся». */
    action: string | null;
    /** Комментарий менеджера (обрезан); нет — null. */
    comment: string | null;
    /** Время записи «ДД.ММ.ГГГГ ЧЧ:ММ» — как в списке. */
    at: string | null;
    /** План следующего события; не записан — поля нет. */
    nextPlan?: CallPassportNextPlan;
}

/** Запись хронологии работы с клиентом (до звонка). */
export interface CallPassportStoryItem {
    /** Дата записи «ДД.ММ.ГГГГ». */
    date: string | null;
    eventType: string | null;
    action: string | null;
    comment: string | null;
}

/**
 * Был ли показ системы раньше: yes — в хронологии проведённая презентация
 * или среди прошлых звонков связки звонок типа «Презентация»; no —
 * хронология прочитана, таких событий нет; unknown — хронологию прочитать
 * не удалось или связка сделок не найдена.
 */
export interface CallPassportShownBefore {
    status: 'yes' | 'no' | 'unknown';
    /** Дата показа «ДД.ММ.ГГГГ» (только при yes, если известна). */
    date?: string | null;
}

/** Первое событие хронологии: откуда пришёл клиент. */
export interface CallPassportOrigin {
    eventType: string;
    date: string | null;
}

/** Поля паспорта звонка, которые добавляет правило client_story. */
export interface CallPassportClientStory {
    callReport?: CallPassportCallReport;
    /** Хронология до звонка, новые первыми; есть только при правиле. */
    story?: CallPassportStoryItem[];
    /** Есть всегда, когда правило включено (метка «паспорт с контекстом»). */
    shownBefore?: CallPassportShownBefore;
    origin?: CallPassportOrigin;
}

/**
 * Раскладка связей, полученная сборщиком паспорта за эту сборку: шаг кодов
 * основной сделки кладёт сюда свой ответ, сборщик истории клиента берёт
 * его, а не спрашивает раскладку второй раз.
 */
export interface CallFamilyHolder {
    value?: CallReportDealFamily;
}
