/**
 * «Просрочено (задачи)» из хранилища задач (задача 5, часть C): границы
 * периода по поясу портала и счёт ТОЙ ЖЕ функцией `isReportTaskOverdue` по
 * строкам базы, сведённым к `ReportTaskRow` — копии правила на SQL нет.
 * Чистые функции.
 */
import {
    isKpiTaskClosedStatus,
    type KpiTaskFactRange,
    type KpiTaskFactRow,
} from '@lib/kpi-task-store';
import { parsePortalInput, type ETimeZone } from '@lib/shared/lib/date';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    isReportTaskOverdue,
    type ReportTaskRow,
} from './report-tasks-overdue.util';

/**
 * Строка базы → задача правила: то же, что `reportTaskRowOf` у строки
 * Битрикса (закрыта — «ждёт контроля» или «завершена»; моменты — мс).
 */
export function reportTaskRowOfFact(row: KpiTaskFactRow): ReportTaskRow {
    return {
        id: row.taskId,
        deadlineAt: row.deadlineAt?.getTime() ?? null,
        closedAt: row.closedAt?.getTime() ?? null,
        closed: isKpiTaskClosedStatus(row.status),
    };
}

/**
 * Срок в периоде для базы: [00:00 первого дня, 00:00 дня после конца) по
 * поясу портала → моменты UTC. Битрикс те же даты `YYYY-MM-DD` фильтра
 * понимает в поясе пользователя приложения — на порталах, где он совпадает
 * с поясом портала, границы одни и те же (иначе расхождение покажет сверка).
 */
export function reportOverdueStoreRange(
    period: Pick<NormalizedReportPeriod, 'fromIso' | 'toIsoExclusive'>,
    timezone: ETimeZone,
): KpiTaskFactRange {
    return {
        deadlineFrom: parsePortalInput(period.fromIso, timezone).toDate(),
        deadlineTo: parsePortalInput(period.toIsoExclusive, timezone).toDate(),
    };
}

/** id сотрудников выборки числами (мусор отбрасывается). */
export const reportResponsibleIds = (userIds: readonly string[]): number[] =>
    userIds
        .map(id => Number(id))
        .filter(id => Number.isSafeInteger(id) && id > 0);

/**
 * userId → число просроченных: у каждого сотрудника выборки (нет задач —
 * 0, как у счёта из Битрикса), правило — `isReportTaskOverdue`.
 */
export function countReportTasksOverdue(
    userIds: readonly string[],
    rows: readonly KpiTaskFactRow[],
    now: number,
): Map<string, number> {
    const counts = new Map<string, number>(userIds.map(id => [id, 0]));
    for (const row of rows) {
        const userId = String(row.responsibleId);
        const count = counts.get(userId);
        if (count === undefined) continue;
        if (isReportTaskOverdue(reportTaskRowOfFact(row), now)) {
            counts.set(userId, count + 1);
        }
    }
    return counts;
}
