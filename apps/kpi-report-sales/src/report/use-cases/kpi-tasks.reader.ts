import type { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { ITaskFilter } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import { BITRIX_LIST_PAGE_SIZE } from '../../shared/lib/list-elements-batch.util';
import {
    KPI_REPORT_TASKS_BATCH_CONTEXT,
    KPI_REPORT_TASKS_PAGES_CAP,
} from '../constants/report-queue.const';
import {
    REPORT_TASK_CLOSED_STATUSES,
    REPORT_TASK_SELECT,
    reportTaskRowOf,
    reportTaskRowsOf,
    type ReportTaskRow,
} from '../lib/report-tasks-overdue.util';

/**
 * Инстанс Битрикса для чтения задач: пакетный `tasks.task.list` (обёртка
 * библиотеки) и отправка батча — того же инстанса.
 */
export interface KpiTasksBitrix {
    batch: {
        task: {
            getList(
                cmdCode: string,
                filter?: ITaskFilter,
                select?: string[],
                order?: { id?: 'asc' | 'ASC' },
                start?: number,
            ): unknown;
        };
    };
    api: Pick<BitrixBaseApi, 'callBatchWithConcurrency'>;
}

/**
 * Границы выборки задач сотрудника. Даты — то, что понимает фильтр
 * `tasks.task.list`: YYYY-MM-DD либо ISO (момент).
 */
export interface KpiTasksRange {
    /** Срок задачи `>=`; не задан — без нижней границы. */
    deadlineFrom?: string;
    /** Срок задачи `<` (эксклюзивно); не задан — без верхней границы. */
    deadlineTo?: string;
    /** Создана `<` (эксклюзивно). */
    createdTo?: string;
    /** Закрыта `>=`. */
    closedFrom?: string;
    /** Закрыта `<` (эксклюзивно). */
    closedTo?: string;
    /** Изменена `>=`. */
    changedFrom?: string;
    /** Только открытые (не «ждёт контроля» и не «завершена»). */
    openOnly?: boolean;
}

/** Что читать: сотрудники, группа обзвона и границы выборки. */
export interface KpiTasksQuery extends KpiTasksRange {
    domain: string;
    departament: readonly BXUserDto[];
    groupId: number;
}

/** Сырые строки по сотрудникам и кого обрезал предохранитель страниц. */
export interface KpiTasksRawResult {
    /** userId → строки `tasks.task.list` без дублей по id (по всем выборкам). */
    tasks: Map<string, Record<string, unknown>[]>;
    /** Сотрудники, у которых какая-то выборка упёрлась в предохранитель. */
    truncatedUserIds: string[];
}

/** Задачи по сотрудникам в отчётном виде и кого обрезал предохранитель. */
export interface KpiTasksReportRows {
    rows: Map<string, ReportTaskRow[]>;
    truncatedUserIds: string[];
}

/** Поток чтения: сотрудник × выборка, курсор `>ID`. */
interface TasksStream {
    userId: string;
    range: number;
    lastId: number;
}

/**
 * Ключ команды: у первой выборки — прежний `tasks_user_{id}_{round}`, у
 * следующих — с номером выборки (ключи одного батча обязаны различаться).
 */
const tasksKey = (stream: TasksStream, round: number): string =>
    stream.range === 0
        ? `tasks_user_${stream.userId}_${round}`
        : `tasks_user_${stream.userId}_q${stream.range}_${round}`;

const rowIdOf = (row: Readonly<Record<string, unknown>>): number => {
    const id = Number(row['id'] ?? row['ID'] ?? 0);
    return Number.isFinite(id) && id > 0 ? id : 0;
};

/**
 * Задачи группы обзвона по сотрудникам (ответственный), без подсчёта total
 * (start=-1): страницы по 50 идут по возрастанию ID (`>ID` последней), за
 * раунд — одна команда на каждый поток «сотрудник × выборка», у которого
 * прошлая страница полная; strict-батч + контроль полноты (пропавшая
 * команда — исключение, тихо неполной выборки нет). Раундов не больше
 * предохранителя — дальше предупреждение. По образцу DealAuditTasksReader
 * (event-sales). НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class KpiTasksReader {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        private readonly timezone: ETimeZone,
        private readonly logger: Logger,
    ) {}

    /** userId → задачи сотрудника (отчётный select). */
    async load(query: KpiTasksQuery): Promise<Map<string, ReportTaskRow[]>> {
        return (await this.loadReport(query)).rows;
    }

    /**
     * userId → задачи сотрудника (отчётный select) и у кого выборка упёрлась
     * в предохранитель страниц (число по нему занижено).
     */
    async loadReport(query: KpiTasksQuery): Promise<KpiTasksReportRows> {
        const { tasks, truncatedUserIds } = await this.loadRaw(
            query,
            [query],
            REPORT_TASK_SELECT,
        );
        const rows = new Map<string, ReportTaskRow[]>();
        for (const [userId, raw] of tasks) {
            rows.set(
                userId,
                raw.flatMap(row => {
                    const task = reportTaskRowOf(row, this.timezone);
                    return task ? [task] : [];
                }),
            );
        }
        return { rows, truncatedUserIds };
    }

    /**
     * Несколько выборок по тем же сотрудникам одним проходом раундов
     * (команды всех потоков — в одних батчах), строки — сырые, со своим
     * select, без дублей по id внутри сотрудника.
     */
    async loadRaw(
        query: Pick<KpiTasksQuery, 'domain' | 'departament' | 'groupId'>,
        ranges: readonly KpiTasksRange[],
        select: readonly string[],
    ): Promise<KpiTasksRawResult> {
        const tasks = new Map<string, Record<string, unknown>[]>(
            query.departament.map(user => [String(user.ID), []]),
        );
        const seen = new Map<string, Set<number>>();
        let pending: TasksStream[] = query.departament.flatMap(user =>
            ranges.map((_range, index) => ({
                userId: String(user.ID),
                range: index,
                lastId: 0,
            })),
        );
        for (
            let round = 0;
            pending.length && round < KPI_REPORT_TASKS_PAGES_CAP;
            round += 1
        ) {
            for (const stream of pending) {
                this.bitrix.batch.task.getList(
                    tasksKey(stream, round),
                    this.filterOf(query.groupId, ranges[stream.range], stream),
                    [...select],
                    { id: 'asc' },
                    -1,
                );
            }
            const merged = mergeBatchResults(
                await this.bitrix.api.callBatchWithConcurrency(1, {
                    strict: true,
                }),
            );
            assertBatchComplete(
                merged,
                pending.map(stream => tasksKey(stream, round)),
                KPI_REPORT_TASKS_BATCH_CONTEXT,
            );
            const next: TasksStream[] = [];
            for (const stream of pending) {
                const raw = reportTaskRowsOf(
                    merged.result[tasksKey(stream, round)],
                );
                const ids = seen.get(stream.userId) ?? new Set<number>();
                seen.set(stream.userId, ids);
                let lastId = stream.lastId;
                for (const row of raw) {
                    const id = rowIdOf(row);
                    if (!id) continue;
                    lastId = Math.max(lastId, id);
                    if (ids.has(id)) continue;
                    ids.add(id);
                    tasks.get(stream.userId)?.push(row);
                }
                if (
                    raw.length >= BITRIX_LIST_PAGE_SIZE &&
                    lastId > stream.lastId
                ) {
                    next.push({ ...stream, lastId });
                }
            }
            pending = next;
        }
        const truncatedUserIds = [
            ...new Set(pending.map(stream => stream.userId)),
        ];
        if (truncatedUserIds.length) {
            this.logger.warn(
                `[${query.domain}] задачи группы обзвона: у сотрудников ` +
                    `${truncatedUserIds.join(', ')} больше ` +
                    `${KPI_REPORT_TASKS_PAGES_CAP * BITRIX_LIST_PAGE_SIZE} задач ` +
                    'за период — учтены первые, просрочки занижены',
            );
        }
        return { tasks, truncatedUserIds };
    }

    private filterOf(
        groupId: number,
        range: KpiTasksRange,
        stream: TasksStream,
    ): ITaskFilter {
        return kpiTasksFilter(groupId, range, stream.userId, stream.lastId);
    }
}

/**
 * Фильтр `tasks.task.list` задач группы обзвона сотрудника в границах
 * выборки; `afterId` — курсор страниц (`>ID`), не задан — без курсора
 * (команда-счётчик `KpiTasksCounter`).
 */
export function kpiTasksFilter(
    groupId: number,
    range: KpiTasksRange,
    userId: string,
    afterId?: number,
): ITaskFilter {
    return {
        RESPONSIBLE_ID: userId,
        GROUP_ID: groupId,
        ...(range.deadlineFrom ? { '>=DEADLINE': range.deadlineFrom } : {}),
        ...(range.deadlineTo ? { '<DEADLINE': range.deadlineTo } : {}),
        ...(range.createdTo ? { '<CREATED_DATE': range.createdTo } : {}),
        ...(range.closedFrom ? { '>=CLOSED_DATE': range.closedFrom } : {}),
        ...(range.closedTo ? { '<CLOSED_DATE': range.closedTo } : {}),
        ...(range.changedFrom ? { '>=CHANGED_DATE': range.changedFrom } : {}),
        ...(range.openOnly
            ? { '!REAL_STATUS': [...REPORT_TASK_CLOSED_STATUSES] }
            : {}),
        ...(afterId === undefined ? {} : { '>ID': afterId }),
    };
}
