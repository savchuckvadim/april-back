/**
 * Условия выборок kpi_task_facts для потребителей (чистые функции): одна
 * форма границ (`KpiTaskFactRange`) на отчёт, «просрочено сейчас», задачи
 * дня дайджеста, снимок для Google-таблицы и прогрев истории. Правила
 * счёта (просрочена ли задача, кандидат ли дня) здесь НЕ живут — только
 * отбор строк, считают потребители теми же функциями, что строки Битрикса.
 */
import type { Prisma } from 'generated/prisma';
import { KPI_TASK_CLOSED_STATUSES } from '../constants/kpi-task-store.const';
import type {
    KpiTaskFactQuery,
    KpiTaskFactRange,
} from '../types/kpi-task-fact.type';

type FactWhere = Prisma.KpiTaskFactWhereInput;
type DateFilter = Prisma.DateTimeNullableFilter<'KpiTaskFact'>;

/** Открытые задачи: статус не из закрытых. */
export const OPEN_TASK_WHERE = {
    status: { notIn: [...KPI_TASK_CLOSED_STATUSES] },
} as const satisfies FactWhere;

/** Закрытые задачи: «ждёт контроля» и «завершена». */
export const CLOSED_TASK_WHERE = {
    status: { in: [...KPI_TASK_CLOSED_STATUSES] },
} as const satisfies FactWhere;

/** `>=` from и `<` to; обе пусты — без условия (undefined). */
function between(from?: Date, to?: Date): DateFilter | undefined {
    if (!from && !to) return undefined;
    return { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };
}

/** Одна выборка → условие строки (пустая дата под условие не попадает). */
export function rangeWhere(range: KpiTaskFactRange): FactWhere {
    const deadlineAt = between(range.deadlineFrom, range.deadlineTo);
    const closedAt = between(range.closedFrom, range.closedTo);
    const taskCreatedAt = between(undefined, range.createdTo);
    const changedAt = between(range.changedFrom);
    const statuses: FactWhere[] = [
        ...(range.openOnly ? [OPEN_TASK_WHERE] : []),
        ...(range.closedOnly ? [CLOSED_TASK_WHERE] : []),
    ];
    return {
        ...(deadlineAt ? { deadlineAt } : {}),
        ...(closedAt ? { closedAt } : {}),
        ...(taskCreatedAt ? { taskCreatedAt } : {}),
        ...(changedAt ? { changedAt } : {}),
        ...(statuses.length ? { AND: statuses } : {}),
    };
}

/**
 * Условие выборки потребителя: портал, группа, ответственные (не заданы —
 * все), хотя бы одна из выборок. Выборок нет или ответственных пусто —
 * null: запрос к базе не нужен.
 */
export function factQueryWhere(query: KpiTaskFactQuery): FactWhere | null {
    if (!query.ranges.length) return null;
    if (query.responsibleIds && !query.responsibleIds.length) return null;
    return {
        portalId: query.portalId,
        groupId: query.groupId,
        ...(query.responsibleIds
            ? { responsibleId: { in: [...new Set(query.responsibleIds)] } }
            : {}),
        OR: query.ranges.map(rangeWhere),
    };
}
