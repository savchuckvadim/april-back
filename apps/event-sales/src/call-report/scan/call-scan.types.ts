import type {
    CallDurationBreakdown,
    CallReconciliation,
} from '@lib/call-lib/call-report/call-catch-up';

/** Параметры скана звонков портала (расписание, догон, ручной запуск, догон за период). */
export interface CallReportScanOptions {
    /**
     * Минимальная длительность звонка, сек — минимум карты порогов портала
     * (CallReportSettingsService.minDurationSec; тип звонка на скане ещё
     * неизвестен). Не задано — дефолт реестра `min_duration_sec_by_type`.
     */
    minDurationSec?: number;
    /** Окно поиска назад, часов (default 25). */
    windowHours?: number;
    /**
     * Нижняя граница окна, ISO (звонки позже неё). Задана — вместо
     * `windowHours`: так догон за период ставит окно по датам.
     */
    sinceIso?: string;
    /**
     * Верхняя граница окна, ISO (звонки раньше неё). Не задана — окно
     * открыто до «сейчас», как у обхода по расписанию.
     */
    untilIso?: string;
    /** Максимум звонков в очередь за один скан (default 10). */
    maxPerRun?: number;
    /**
     * ДЕМО-режим портала: анализировать только этих сотрудников (bitrix-id).
     * Источник — суффикс домена в CALL_REPORT_DOMAINS
     * (`domain:222|323`). Применяется ПОВЕРХ фильтра отдела продаж.
     */
    allowedUserIds?: number[];
    /**
     * Создавать базовый элемент смарта после анализа каждого звонка.
     * Флаг едет в payload джоба и исполняется процессором — так cron
     * доводит звонок до карточки в Битриксе, а не только до БД.
     */
    createSmartItem?: boolean;
    /**
     * Смоук (B12): не останавливать звонок порогом длительности своего
     * типа после классификации — едет в payload джоба, применяется
     * конвейером (call-duration-gate.util). Крон флаг не ставит.
     */
    ignoreDurationGate?: boolean;
    /**
     * Фильтр «только отдел продаж» из настроек портала (склейка портал →
     * env уже сделана CallReportSettingsService); без него — глобальный
     * env CALL_REPORT_SALES_ONLY.
     */
    salesOnly?: boolean;
    /**
     * Потолок строк выборки телефонии за проход. Дефолт — в
     * VoximplantCallsService; поднимать имеет смысл только для догона по
     * широкому окну без фильтра сотрудников.
     */
    maxRows?: number;
    /**
     * Не создавать карточки «AI-анализ звонков» и записи в таймлайне сделок:
     * разбор пишется только в базу. Едет в задание звонка. Звонки без сделки и
     * лида получают это всегда, независимо от флага.
     */
    skipCard?: boolean;
    /** Не слать РОПу алерт по риску в разборе (догон прошлых звонков). Едет в задание. */
    skipAlerts?: boolean;
    /**
     * Только посчитать: те же правила отбора, но ничего не бронируется и не
     * ставится в очередь, лимит `maxPerRun` не действует. Запросы к Битриксу
     * на проверку дел и поиск сделок идут, записей нет.
     */
    dryRun?: boolean;
}

export interface CallReportScanResult {
    domain: string;
    found: number;
    alreadyProcessed: number;
    skippedNonDeal: number;
    skippedNoAudio: number;
    skippedNotSales: number;
    /** Отсеяно демо-фильтром сотрудников (allowedUserIds). */
    skippedNotDemo?: number;
    /** Звонок закончился меньше выдержки назад — возьмётся следующим обходом. */
    skippedTooFresh: number;
    /**
     * Взято звонков, чьё дело не у сделки и не у лида (контакт, компания,
     * смарт-процесс): настройка «брать все звонки сотрудников».
     */
    takenByClientCard: number;
    /** Из них — у скольких нашлась сделка для контекста (разбор привязан к ней). */
    resolvedDeal: number;
    /** Возьмётся (подсчёт) или взято (запуск) — по решению отбора. */
    willTake: number;
    /** «Возьмётся» по длительности: до 3 минут, 3–10, 10–25, от 25. */
    willTakeByDuration: CallDurationBreakdown;
    enqueued: number;
    /** Сверка с телефонией — только в режиме подсчёта (dryRun). */
    reconciliation?: CallReconciliation;
    /**
     * Выборка телефонии оказалась неполной (упёрлись в лимит строк или
     * Битрикс не отдал страницу) — часть звонков этот проход НЕ УВИДЕЛ.
     */
    truncated?: boolean;
    /** Сколько звонков всего по фильтру у Битрикса; null — не сообщил. */
    totalByFilter?: number | null;
}
