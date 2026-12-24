/**
 * Сборка партиции задач дня одного сотрудника из кандидатов и истории:
 * линия → классификация → строки списка. Чистая функция — без Битрикса.
 */
import type {
    DigestTaskCandidate,
    DigestTaskClass,
    DigestTaskHistoryEvent,
    DigestTaskRow,
    DigestTasksBounds,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';
import {
    classifyDigestTask,
    isDigestTaskCounted,
} from './digest-task-classify.util';
import { buildDigestTaskLine } from './digest-task-line.util';
import { isoOf } from './digest-tasks-bounds.util';

/** Прочитанная история: события по задачам и кого не дочитали. */
export interface DigestTasksHistory {
    events: ReadonlyMap<number, readonly DigestTaskHistoryEvent[]>;
    missing: ReadonlySet<number>;
}

export interface DigestTasksPartitionInput {
    userId: number;
    candidates: readonly DigestTaskCandidate[];
    history: DigestTasksHistory;
    bounds: DigestTasksBounds;
    /** Выгрузка задач сотрудника упёрлась в предохранитель страниц. */
    pagesTruncated: boolean;
    /** Кандидаты из хранилища задач — без названий и привязок CRM. */
    textless?: boolean;
}

function rowOf(
    task: DigestTaskCandidate,
    value: DigestTaskClass,
): DigestTaskRow {
    return {
        id: task.id,
        title: task.title,
        responsibleId: task.responsibleId,
        createdAt: isoOf(task.createdAt),
        deadlineNow: isoOf(task.deadlineAt),
        deadlineAtStart: isoOf(value.deadlineAtStart),
        closedAt: isoOf(task.closedAt),
        closed: task.closed,
        morning: value.morning,
        morningNight: value.morningNight,
        ever: value.ever,
        everKind: value.everKind,
        movedAway: value.movedAway,
        now: value.now,
        nowKind: value.nowKind,
        closedInDay: value.closed,
        closedKind: value.closedKind,
        crm: [...task.crm],
    };
}

/** Порядок списка: по текущему сроку (без срока — в конце), затем по id. */
const byDeadline = (a: DigestTaskRow, b: DigestTaskRow): number => {
    if (a.deadlineNow !== b.deadlineNow) {
        if (a.deadlineNow === null) return 1;
        if (b.deadlineNow === null) return -1;
        return a.deadlineNow < b.deadlineNow ? -1 : 1;
    }
    return a.id - b.id;
};

/**
 * Партиция сотрудника: только задачи, попавшие хоть в одну колонку.
 * История не нужна — линия по текущему состоянию; нужна, но не прочитана
 * (предохранитель) — «С утра» и «Хоть раз» по задаче не считаются.
 */
export function buildDigestTasksPartition(
    input: DigestTasksPartitionInput,
): DigestTasksUserPartition {
    const { bounds, history } = input;
    const rows: DigestTaskRow[] = [];
    let historyMissing = 0;
    for (const task of input.candidates) {
        const missing = history.missing.has(task.id);
        if (missing) historyMissing += 1;
        const line = missing
            ? null
            : buildDigestTaskLine(task, history.events.get(task.id) ?? null);
        const value = classifyDigestTask(task, line, bounds);
        if (isDigestTaskCounted(value)) rows.push(rowOf(task, value));
    }
    rows.sort(byDeadline);
    return {
        date: bounds.date,
        userId: input.userId,
        dayStart: new Date(bounds.t0).toISOString(),
        morningKnown: bounds.now >= bounds.t0,
        rows,
        historyMissing,
        pagesTruncated: input.pagesTruncated,
        truncated: historyMissing > 0 || input.pagesTruncated,
        computedAt: new Date(bounds.now).toISOString(),
        ...(input.textless ? { textless: true } : {}),
    };
}
