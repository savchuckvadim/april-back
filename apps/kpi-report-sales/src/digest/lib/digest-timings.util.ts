/**
 * Замер этапов генерации дайджеста: секундомер и строка журнала (одна на
 * генерацию) — по ней решается, что делать с медленными этапами.
 * Чистые функции.
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_LOG_TAG } from '../constants/digest.const';
import type {
    DigestTasksStats,
    DigestTimings,
} from '../types/digest-timings.type';

/** Секундомер: вызов отдаёт мс с момента запуска. */
export function stopwatch(): () => number {
    const startedAt = Date.now();
    return () => Date.now() - startedAt;
}

/** Нулевые счётчики задач дня. */
export const emptyDigestTasksStats = (): DigestTasksStats => ({
    tasks: 0,
    history: 0,
});

/**
 * Строка замера: «[digest] <портал> <день>: записи N мс (источник),
 * звонки N мс (источник), задачи N мс (задач K, история M), просрочки
 * N мс, презентации N мс, всего N мс».
 */
export function formatDigestTimings(
    domain: string,
    date: IsoDate,
    timings: DigestTimings,
): string {
    const { records, calls, tasks } = timings;
    return (
        `${KPI_DIGEST_LOG_TAG} ${domain} ${date}: ` +
        `записи ${records.ms} мс (${records.source}), ` +
        `звонки ${calls.ms} мс (${calls.source}), ` +
        `задачи ${tasks.ms} мс (задач ${tasks.tasks}, история ${tasks.history}), ` +
        `просрочки ${timings.overdueMs} мс, ` +
        `презентации ${timings.presentationsMs} мс, ` +
        `всего ${timings.totalMs} мс`
    );
}
