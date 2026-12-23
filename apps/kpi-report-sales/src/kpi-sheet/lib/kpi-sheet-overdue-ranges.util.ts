/**
 * «Просрочено на конец дня» из хранилища задач (задача 5, часть C) — те
 * же границы, что у счётчиков Битрикса снимка (чистые функции): открытые со
 * сроком раньше конца дня и созданные раньше конца дня; снимок уже после
 * конца дня — плюс закрытые ПОСЛЕ конца дня (на конец дня были открыты).
 * У второй выборки, в отличие от счётчика Битрикса, есть условие на
 * закрытый статус: переоткрытая задача с оставшейся датой закрытия не
 * считается дважды.
 */
import type { KpiTaskFactRange } from '@lib/kpi-task-store';

export function kpiSheetOverdueRanges(
    dayEnd: Date,
    now: Date,
): KpiTaskFactRange[] {
    const ranges: KpiTaskFactRange[] = [
        { openOnly: true, deadlineTo: dayEnd, createdTo: dayEnd },
    ];
    if (now.getTime() >= dayEnd.getTime()) {
        ranges.push({
            closedOnly: true,
            closedFrom: dayEnd,
            deadlineTo: dayEnd,
            createdTo: dayEnd,
        });
    }
    return ranges;
}

/** Число каждому сотруднику ростера (нет задач — 0: «0» ≠ «снимка не было»). */
export function kpiSheetRosterCounts(
    userIds: readonly string[],
    counts: ReadonlyMap<number, number>,
): Map<string, number> {
    return new Map(userIds.map(id => [id, counts.get(Number(id)) ?? 0]));
}
