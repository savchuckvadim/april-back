import type { DayStoreGateWait } from '../constants/day-store-gate.const';
import type { DayStoreReportLabel } from '../constants/day-store.const';
import type { StoredReportFacts } from '../lib/stored-report.util';

/** Что просит отчёт: портал, период (дни включительно), сотрудники. */
export interface DayStoreReportQuery {
    domain: string;
    from: string;
    to: string;
    /** id сотрудников Битрикса (пустые и мусор отбрасываются). */
    userIds: readonly (string | number | null | undefined)[];
    now?: Date;
    /** Кто спрашивает — в строках журнала; не задано — вид источника. */
    label?: DayStoreReportLabel;
    /**
     * Сколько ждать идущую дочитку. Не задано — `short` (20 с, закрытый день
     * 90 с); `long` (180 с) — только обработчик очереди отчёта.
     */
    topUpWait?: DayStoreGateWait;
}

/**
 * Ранний ответ отчёта по частям: записи хранилища на момент последней
 * удачной дочитки (`asOf`), пока идёт свежая (`earlyGateAnswer`).
 */
export type DayStoreProvisionalFacts = (
    facts: StoredReportFacts,
    asOf: Date,
) => Promise<void>;

/** Записи для отчёта: плюс коды действий «К исполнению» (нет колонок — null). */
export interface DayStoreEventsQuery extends DayStoreReportQuery {
    dueActionCodes: readonly string[] | null;
    /**
     * Отчёт по частям (только с `topUpWait: long`): дочитка идёт дольше
     * ~3 с — сюда записи на момент последней удачной дочитки, а
     * `eventFacts` ждёт её конца и отдаёт окончательные (перечитаны из
     * базы) или null (дочитке не верим — отчёт из Битрикса, как раньше).
     * Не задано — как раньше.
     */
    onProvisional?: DayStoreProvisionalFacts;
}

/** Что просит дайджест: портал и один день — все сотрудники портала. */
export interface DayStoreDayQuery {
    domain: string;
    /** День YYYY-MM-DD. */
    day: string;
    now?: Date;
    label?: DayStoreReportLabel;
}
