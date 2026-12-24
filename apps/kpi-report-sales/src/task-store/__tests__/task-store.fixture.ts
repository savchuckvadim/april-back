/**
 * Фикстуры хранилища задач: Битрикс задач в памяти (`tasks.task.list` с
 * курсором `>ID`, страница 50, фильтры проходов) и репозиторий строк в
 * памяти (upsert, удаления, открытые id) — проходы проверяются целиком,
 * без моков на каждый вызов.
 */
import type {
    KpiTaskDeleteExceptSeenOptions,
    KpiTaskFactRow,
    KpiTaskSyncState,
    KpiTaskWriteResult,
} from '@lib/kpi-task-store';
import { KPI_TASK_CLOSED_STATUSES } from '@lib/kpi-task-store';
import type { ITaskFilter } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import type { KpiTaskStoreFacts } from '../lib/task-store-pass.types';
import type { KpiTaskStoreBitrix } from '../use-cases/task-store.reader';

export const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
export const GROUP = 89;
export const PAGE = 50;

/** Задача, как её отдаёт Битрикс (camelCase, даты со смещением). */
export interface RawTask {
    id: string;
    groupId: string;
    responsibleId: string;
    realStatus: string;
    createdDate: string;
    deadline: string | null;
    closedDate: string | null;
    changedDate: string;
}

/** Задача группы: открыта, срок и изменение — с московским смещением. */
export const rawTask = (id: number, patch: Partial<RawTask> = {}): RawTask => ({
    id: String(id),
    groupId: String(GROUP),
    responsibleId: '12',
    realStatus: '2',
    createdDate: '2026-12-01T10:00:00+03:00',
    deadline: '2026-12-20T18:00:00+03:00',
    closedDate: null,
    changedDate: '2026-12-01T10:00:00+03:00',
    ...patch,
});

/** Задачи 1…count (ids подряд), можно поправить каждую. */
export const rawTasks = (
    count: number,
    patch: (id: number) => Partial<RawTask> = () => ({}),
): RawTask[] =>
    Array.from({ length: count }, (_, index) =>
        rawTask(index + 1, patch(index + 1)),
    );

const CLOSED = KPI_TASK_CLOSED_STATUSES.map(String);

function matches(task: RawTask, filter: ITaskFilter): boolean {
    const id = Number(task.id);
    if (filter['>ID'] !== undefined && !(id > Number(filter['>ID'])))
        return false;
    if (Array.isArray(filter['ID']) && !filter['ID'].map(Number).includes(id)) {
        return false;
    }
    if (
        filter['GROUP_ID'] !== undefined &&
        task.groupId !== String(filter['GROUP_ID'])
    ) {
        return false;
    }
    if (
        filter['!REAL_STATUS'] !== undefined &&
        CLOSED.includes(task.realStatus)
    ) {
        return false;
    }
    const changedFrom: unknown = filter['>=CHANGED_DATE'];
    if (
        typeof changedFrom === 'string' &&
        Date.parse(task.changedDate) < Date.parse(changedFrom)
    ) {
        return false;
    }
    return true;
}

/** Битрикс задач в памяти: страницы по 50 по возрастанию id; сбой — на N-м запросе. */
export class FakeTaskBitrix implements KpiTaskStoreBitrix {
    readonly calls: ITaskFilter[] = [];
    /** Ответы целиком (с `time`) — для защиты по лимиту. */
    time: Record<string, number> = { operating: 0 };
    failOnCall: number | null = null;

    constructor(public tasks: RawTask[]) {}

    readonly task = {
        getList: (
            filter: ITaskFilter = {},
            _select?: string[],
            _order?: { id?: 'asc' },
            start?: number,
        ): Promise<unknown> => {
            this.calls.push(filter);
            if (start !== -1) throw new Error('ожидался start: -1');
            if (this.failOnCall === this.calls.length) {
                return Promise.reject(new Error('Битрикс: таймаут'));
            }
            const tasks = this.tasks
                .filter(task => matches(task, filter))
                .sort((a, b) => Number(a.id) - Number(b.id))
                .slice(0, PAGE);
            return Promise.resolve({ result: { tasks }, time: this.time });
        },
    };
}

/** Репозиторий строк хранилища в памяти (портал один). */
export class MemoryFacts implements KpiTaskStoreFacts {
    readonly rows = new Map<number, KpiTaskFactRow>();
    upserts = 0;

    constructor(initial: KpiTaskFactRow[] = []) {
        for (const row of initial) this.rows.set(row.taskId, row);
    }

    upsertMany(
        _portalId: bigint,
        rows: readonly KpiTaskFactRow[],
    ): Promise<KpiTaskWriteResult> {
        this.upserts += 1;
        let inserted = 0;
        let updated = 0;
        for (const row of rows) {
            if (this.rows.has(row.taskId)) updated += 1;
            else inserted += 1;
            this.rows.set(row.taskId, row);
        }
        return Promise.resolve({
            inserted,
            updated,
            unchanged: 0,
            duplicates: 0,
        });
    }

    deleteByTaskIds(
        _portalId: bigint,
        ids: readonly number[],
    ): Promise<number> {
        let deleted = 0;
        for (const id of ids) if (this.rows.delete(id)) deleted += 1;
        return Promise.resolve(deleted);
    }

    deleteExceptSeen(
        _portalId: bigint,
        seen: ReadonlySet<number>,
        options: KpiTaskDeleteExceptSeenOptions,
    ): Promise<number> {
        let deleted = 0;
        for (const [id, row] of [...this.rows]) {
            if (!seen.has(id) || row.groupId !== options.groupId) {
                this.rows.delete(id);
                deleted += 1;
            }
        }
        return Promise.resolve(deleted);
    }

    listOpenTaskIds(): Promise<number[]> {
        return Promise.resolve(
            [...this.rows.values()]
                .filter(row => !KPI_TASK_CLOSED_STATUSES.includes(row.status))
                .map(row => row.taskId)
                .sort((a, b) => a - b),
        );
    }

    countRows(): Promise<number> {
        return Promise.resolve(this.rows.size);
    }
}

/** Строка хранилища (как после разбора задачи группы). */
export const factRow = (
    taskId: number,
    patch: Partial<KpiTaskFactRow> = {},
): KpiTaskFactRow => ({
    taskId,
    groupId: GROUP,
    responsibleId: 12,
    status: 2,
    createdAt: new Date('2026-12-01T07:00:00Z'),
    deadlineAt: new Date('2026-12-20T15:00:00Z'),
    closedAt: null,
    changedAt: new Date('2026-12-01T07:00:00Z'),
    ...patch,
});

/** Строка состояния портала с полной загрузкой группы 89. */
export const syncState = (
    patch: Partial<KpiTaskSyncState> = {},
): KpiTaskSyncState => ({
    portalId: 1n,
    groupId: GROUP,
    cursorChangedAt: new Date('2026-12-23T06:00:00Z'),
    fullLoadedAt: new Date('2026-12-20T00:40:00Z'),
    openReloadedAt: new Date('2026-12-23T00:35:00Z'),
    deltaAt: new Date('2026-12-23T06:00:00Z'),
    status: 'ok',
    rowsCount: 0,
    error: null,
    createdAt: new Date('2026-12-20T00:30:00Z'),
    updatedAt: new Date('2026-12-23T06:00:00Z'),
    ...patch,
});
