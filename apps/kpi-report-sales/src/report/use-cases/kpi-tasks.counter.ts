import {
    assertBatchComplete,
    IncompleteBatchError,
    mergeBatchResults,
    type MergedBatchResults,
} from '../../shared/lib/batch-completeness.util';
import { BITRIX_LIST_PAGE_SIZE } from '../../shared/lib/list-elements-batch.util';
import { KPI_TASKS_COUNT_CHUNK } from '../constants/report-queue.const';
import { reportTaskRowsOf } from '../lib/report-tasks-overdue.util';
import {
    kpiTasksFilter,
    type KpiTasksBitrix,
    type KpiTasksQuery,
} from './kpi-tasks.reader';

/** Команде-счётчику нужен только total — строки не нужны (одно поле). */
const COUNT_SELECT = ['ID'];

/** `start: 0` — Битрикс считает total по фильтру (при -1 — нет). */
const COUNT_START = 0;

const countKey = (userId: string): string => `tasks_count_user_${userId}`;

/**
 * Число задач команды: total. Пустой (неполный) ответ может прийти без
 * total — тогда число строк ответа, если страница неполная (< 50): это и
 * есть все задачи. Полная страница без total — число неизвестно:
 * IncompleteBatchError (выше — fail-open, как у пропавшей команды), а не
 * тихие «50».
 */
function totalOf(
    merged: MergedBatchResults,
    key: string,
    context: string,
): number {
    const total = Number(merged.totals[key]);
    if (merged.totals[key] !== undefined && Number.isFinite(total)) {
        return total;
    }
    const rows = reportTaskRowsOf(merged.result[key]).length;
    if (rows < BITRIX_LIST_PAGE_SIZE) return rows;
    throw new IncompleteBatchError(
        `Битрикс не вернул total команды ${key} при полной странице ` +
            `(${context}): число задач неизвестно, данные не отдаём.`,
    );
}

/**
 * Число задач группы обзвона по сотрудникам — одной командой на сотрудника:
 * `tasks.task.list` со `start: 0` отдаёт total по фильтру (пробы 18.12.2026
 * на garantservisvoronezh: 18 сотрудников — 2 с, сумма совпала с запросом
 * по группе). Без перебора страниц и без предохранителя страниц
 * `KpiTasksReader`. Команды — strict-батчем того же инстанса, пачками до 50
 * последовательно (без параллели); пропавшая команда — исключение
 * (`assertBatchComplete`). НЕ Injectable: инстанс Битрикса — параметр.
 */
export class KpiTasksCounter {
    constructor(private readonly bitrix: KpiTasksBitrix) {}

    /** userId → число задач под фильтр (есть у каждого запрошенного). */
    async count(
        query: KpiTasksQuery,
        context: string,
    ): Promise<Map<string, number>> {
        const counts = new Map<string, number>();
        const userIds = [
            ...new Set(query.departament.map(user => String(user.ID))),
        ];
        for (let i = 0; i < userIds.length; i += KPI_TASKS_COUNT_CHUNK) {
            const part = userIds.slice(i, i + KPI_TASKS_COUNT_CHUNK);
            for (const userId of part) {
                this.bitrix.batch.task.getList(
                    countKey(userId),
                    kpiTasksFilter(query.groupId, query, userId),
                    [...COUNT_SELECT],
                    { id: 'asc' },
                    COUNT_START,
                );
            }
            const merged = mergeBatchResults(
                await this.bitrix.api.callBatchWithConcurrency(1, {
                    strict: true,
                }),
            );
            assertBatchComplete(merged, part.map(countKey), context);
            for (const userId of part) {
                counts.set(userId, totalOf(merged, countKey(userId), context));
            }
        }
        return counts;
    }
}
