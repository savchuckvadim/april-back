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

/** Что читать: сотрудники, группа обзвона и границы срока задач. */
export interface KpiTasksQuery {
    domain: string;
    departament: readonly BXUserDto[];
    groupId: number;
    /** Срок задачи `>=` (YYYY-MM-DD); не задан — без нижней границы. */
    deadlineFrom?: string;
    /** Срок задачи `<` (YYYY-MM-DD, эксклюзивно); не задан — без верхней границы. */
    deadlineTo?: string;
    /** Только открытые (не «ждёт контроля» и не «завершена»). */
    openOnly?: boolean;
}

const tasksKey = (userId: string | number, round: number): string =>
    `tasks_user_${userId}_${round}`;

/**
 * Задачи группы обзвона по сотрудникам (ответственный), без подсчёта total
 * (start=-1): страницы по 50 идут по возрастанию ID (`>ID` последней), за
 * раунд — одна команда на сотрудника, у кого прошлая страница полная;
 * strict-батч + контроль полноты (пропавшая команда — исключение, тихо
 * неполной выборки нет). Раундов не больше предохранителя — дальше
 * предупреждение. По образцу DealAuditTasksReader (event-sales).
 * НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class KpiTasksReader {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        private readonly timezone: ETimeZone,
        private readonly logger: Logger,
    ) {}

    /** userId → задачи сотрудника. */
    async load(query: KpiTasksQuery): Promise<Map<string, ReportTaskRow[]>> {
        const tasks = new Map<string, ReportTaskRow[]>(
            query.departament.map(user => [String(user.ID), []]),
        );
        let pending = query.departament.map(user => ({
            userId: String(user.ID),
            lastId: 0,
        }));
        for (
            let round = 0;
            pending.length && round < KPI_REPORT_TASKS_PAGES_CAP;
            round += 1
        ) {
            for (const entry of pending) {
                this.bitrix.batch.task.getList(
                    tasksKey(entry.userId, round),
                    this.filterOf(query, entry.userId, entry.lastId),
                    REPORT_TASK_SELECT,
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
                pending.map(entry => tasksKey(entry.userId, round)),
                KPI_REPORT_TASKS_BATCH_CONTEXT,
            );
            const next: typeof pending = [];
            for (const entry of pending) {
                const raw = reportTaskRowsOf(
                    merged.result[tasksKey(entry.userId, round)],
                );
                const rows = raw.flatMap(row => {
                    const task = reportTaskRowOf(row, this.timezone);
                    return task ? [task] : [];
                });
                tasks.get(entry.userId)?.push(...rows);
                const lastId = Math.max(entry.lastId, ...rows.map(r => r.id));
                if (
                    raw.length >= BITRIX_LIST_PAGE_SIZE &&
                    lastId > entry.lastId
                ) {
                    next.push({ userId: entry.userId, lastId });
                }
            }
            pending = next;
        }
        if (pending.length) {
            this.logger.warn(
                `[${query.domain}] задачи группы обзвона: у сотрудников ` +
                    `${pending.map(entry => entry.userId).join(', ')} больше ` +
                    `${KPI_REPORT_TASKS_PAGES_CAP * BITRIX_LIST_PAGE_SIZE} задач ` +
                    'за период — учтены первые, просрочки занижены',
            );
        }
        return tasks;
    }

    private filterOf(
        query: KpiTasksQuery,
        userId: string,
        lastId: number,
    ): ITaskFilter {
        return {
            RESPONSIBLE_ID: userId,
            GROUP_ID: query.groupId,
            ...(query.deadlineFrom ? { '>=DEADLINE': query.deadlineFrom } : {}),
            ...(query.deadlineTo ? { '<DEADLINE': query.deadlineTo } : {}),
            ...(query.openOnly
                ? { '!REAL_STATUS': [...REPORT_TASK_CLOSED_STATUSES] }
                : {}),
            '>ID': lastId,
        };
    }
}
