/**
 * Свёртка строк voximplant.statistic.get в «местный день × час ×
 * сотрудник» (kpi_call_facts). Правила — ровно те, что у старых ручек:
 *
 *  - бакеты статистики звонков (`CallingStatisticUseCase`, CALLING_TYPES):
 *    «все» — любая строка сотрудника (любой CALL_TYPE и итог, длительность
 *    от 0); «> N с» — CALL_DURATION строго больше N (фильтр `>CALL_DURATION`);
 *  - эфир (`airtime-cell.util`, выборка `>CALL_DURATION: 0`): звонок —
 *    строка длиннее 0 с, секунды — CALL_DURATION (`Number() || 0`),
 *    входящие — CALL_TYPE 2 и 3, исходящие — 1 и 4 (VOX_*_CALL_TYPES),
 *    прочие типы — только в общих звонках и секундах эфира.
 *
 * Сотрудник — PORTAL_USER_ID (у старых ручек это фильтр по сотруднику);
 * строки без сотрудника не считаются нигде. Час и день — МЕСТНОЕ время
 * портала из CALL_START_DATE (приходит со смещением). Чистые функции.
 */
import {
    emptyKpiCallCounts,
    type KpiCallCounts,
    type KpiCallHourInput,
} from '@lib/kpi-day-store';
import {
    VOX_INCOMING_CALL_TYPES,
    VOX_OUTGOING_CALL_TYPES,
    type VoximplantAirtimeRow,
} from '../../../airtime/types/airtime-statistic.type';
import {
    CALLING_TYPES,
    type CallingDuration,
} from '../../../report/types/calling-statistic.type';
import { portalHourOf } from '../../lib/day-store-clock.util';

/** Бакет статистики звонков → поле строки часа. */
export const CALL_BUCKET_FIELDS = {
    all: 'callsAll',
    30: 'calls30',
    60: 'calls60',
    180: 'calls180',
    300: 'calls300',
    600: 'calls600',
} as const satisfies Record<CallingDuration, keyof KpiCallCounts>;

/** Пороги «> N с» бакетов (без «все») — из CALLING_TYPES. */
const THRESHOLDS = CALLING_TYPES.flatMap(type =>
    type.id === 'all' ? [] : [type.id],
);

const isIn = (list: readonly number[], value: number): boolean =>
    list.includes(value);

/** Добавить звонок в счётчики часа. */
export function applyCallRow(
    counts: KpiCallCounts,
    row: Pick<VoximplantAirtimeRow, 'CALL_DURATION' | 'CALL_TYPE'>,
): void {
    const seconds = Number(row.CALL_DURATION) || 0;
    counts.callsAll += 1;
    for (const threshold of THRESHOLDS) {
        if (seconds > threshold) counts[CALL_BUCKET_FIELDS[threshold]] += 1;
    }
    if (seconds <= 0) return;
    counts.callsAnswered += 1;
    counts.secondsAll += seconds;
    const type = Number(row.CALL_TYPE);
    if (isIn(VOX_INCOMING_CALL_TYPES, type)) {
        counts.callsIn += 1;
        counts.secondsIn += seconds;
    } else if (isIn(VOX_OUTGOING_CALL_TYPES, type)) {
        counts.callsOut += 1;
        counts.secondsOut += seconds;
    }
}

/** Итог свёртки: строки часов и сколько строк статистики не попало никуда. */
export interface CallRollup {
    rows: KpiCallHourInput[];
    /** Строк без сотрудника (не считаются и старыми ручками). */
    withoutUser: number;
    /** Строк без разборчивого времени начала. */
    withoutDate: number;
}

/** Строки статистики → часы портала по сотрудникам (по дню, часу, id). */
export function rollupCallRows(
    rows: readonly VoximplantAirtimeRow[],
    domain: string,
): CallRollup {
    const cells = new Map<string, KpiCallHourInput>();
    let withoutUser = 0;
    let withoutDate = 0;
    for (const row of rows) {
        const userId = Number(row.PORTAL_USER_ID);
        if (!Number.isInteger(userId) || userId <= 0) {
            withoutUser += 1;
            continue;
        }
        const startedAt = Date.parse(String(row.CALL_START_DATE ?? ''));
        if (Number.isNaN(startedAt)) {
            withoutDate += 1;
            continue;
        }
        const { day, hour } = portalHourOf(domain, new Date(startedAt));
        const key = `${day}|${hour}|${userId}`;
        let cell = cells.get(key);
        if (!cell) {
            cell = { day, hour, userId, ...emptyKpiCallCounts() };
            cells.set(key, cell);
        }
        applyCallRow(cell, row);
    }
    const sorted = [...cells.values()].sort(
        (a, b) =>
            a.day.localeCompare(b.day) ||
            a.hour - b.hour ||
            a.userId - b.userId,
    );
    return { rows: sorted, withoutUser, withoutDate };
}

/** Сумма звонков строк (число строк состояния дня). */
export const totalCalls = (rows: readonly KpiCallHourInput[]): number =>
    rows.reduce((sum, row) => sum + row.callsAll, 0);
