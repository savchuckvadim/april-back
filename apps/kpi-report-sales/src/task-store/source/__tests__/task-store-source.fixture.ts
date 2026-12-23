/**
 * Фикстура порта хранилища задач для потребителей: НАСТОЯЩИЙ
 * `KpiTaskStoreRun` (решение о базе, сверка, прежний путь) поверх строк
 * базы в памяти — отчёт, дайджест и лист проверяются целиком, без моков на
 * каждое решение. Выборка строк в памяти — те же условия, что у
 * `factQueryWhere` (from — включительно, to — исключительно, пустая дата
 * под условие не попадает).
 */
import {
    KPI_TASK_CLOSED_STATUSES,
    KPI_TASK_SYNC_STATUS,
    type KpiTaskFactQuery,
    type KpiTaskFactRange,
    type KpiTaskFactRow,
    type KpiTaskSyncState,
} from '@lib/kpi-task-store';
import {
    REPORT_TASK_STORE_MODE,
    type ReportTaskStoreMode,
} from '@lib/portal-lib/store/app-settings';
import type { KpiTaskStoreEntryDelta } from '../../services/task-store-entry-delta.service';
import { KpiTaskStoreRun } from '../kpi-task-store.run';
import type {
    KpiTaskStoreSourcePort,
    KpiTaskStoreTarget,
} from '../task-store-source.types';

export const STORE_PORTAL_ID = 5n;

/** Строка базы: задача группы, даты — моменты ISO. */
export const factRow = (
    taskId: number,
    patch: Partial<KpiTaskFactRow> = {},
): KpiTaskFactRow => ({
    taskId,
    groupId: 89,
    responsibleId: 7,
    status: 2,
    createdAt: new Date('2026-12-01T07:00:00Z'),
    deadlineAt: new Date('2026-12-10T15:00:00Z'),
    closedAt: null,
    changedAt: new Date('2026-12-01T07:00:00Z'),
    ...patch,
});

/** Строка загрузки: полная загрузка вчера, дочитка `deltaAt`. */
export const readySync = (
    patch: Partial<KpiTaskSyncState> = {},
): KpiTaskSyncState => ({
    portalId: STORE_PORTAL_ID,
    groupId: 89,
    cursorChangedAt: new Date('2026-12-23T06:00:00Z'),
    fullLoadedAt: new Date('2026-12-22T00:40:00Z'),
    openReloadedAt: new Date('2026-12-23T00:30:00Z'),
    deltaAt: new Date('2026-12-23T06:59:30Z'),
    status: KPI_TASK_SYNC_STATUS.ok,
    rowsCount: 0,
    error: null,
    createdAt: null,
    updatedAt: null,
    ...patch,
});

const CLOSED: readonly number[] = KPI_TASK_CLOSED_STATUSES;

const inRange = (
    value: Date | null,
    from: Date | undefined,
    to: Date | undefined,
): boolean => {
    if (!from && !to) return true;
    if (!value) return false;
    if (from && value.getTime() < from.getTime()) return false;
    return !(to && value.getTime() >= to.getTime());
};

/** Строка подходит под выборку (как SQL `rangeWhere`). */
export function factInRange(
    row: KpiTaskFactRow,
    range: KpiTaskFactRange,
): boolean {
    if (range.openOnly && CLOSED.includes(row.status)) return false;
    if (range.closedOnly && !CLOSED.includes(row.status)) return false;
    return (
        inRange(row.deadlineAt, range.deadlineFrom, range.deadlineTo) &&
        inRange(row.closedAt, range.closedFrom, range.closedTo) &&
        inRange(row.createdAt, undefined, range.createdTo) &&
        inRange(row.changedAt, range.changedFrom, undefined)
    );
}

/** Строки выборки потребителя (портал не проверяется — одна база). */
export function factsOfQuery(
    rows: readonly KpiTaskFactRow[],
    query: KpiTaskFactQuery,
): KpiTaskFactRow[] {
    const responsible = query.responsibleIds
        ? new Set(query.responsibleIds)
        : null;
    return rows
        .filter(
            row =>
                row.groupId === query.groupId &&
                (!responsible ||
                    (row.responsibleId !== null &&
                        responsible.has(row.responsibleId))) &&
                query.ranges.some(range => factInRange(row, range)),
        )
        .sort((a, b) => a.taskId - b.taskId);
}

export interface TaskStoreFixtureOptions {
    mode?: ReportTaskStoreMode;
    sync?: KpiTaskSyncState | null;
    rows?: readonly KpiTaskFactRow[];
    entry?: KpiTaskStoreEntryDelta;
    intervalMin?: number;
    /** Ошибка чтения строк базы (мок Prisma, кидающий исключение). */
    factsError?: Error;
    /** Ошибка чтения строки загрузки. */
    syncError?: Error;
}

/** Порт с настоящим решением о базе поверх строк в памяти. */
export function taskStoreFixture(options: TaskStoreFixtureOptions = {}) {
    const rows = options.rows ?? [];
    const fail = <T>(value: () => T): Promise<T> =>
        options.factsError
            ? Promise.reject(options.factsError)
            : Promise.resolve(value());
    const facts = {
        findInRanges: jest.fn((query: KpiTaskFactQuery) =>
            fail(() => factsOfQuery(rows, query)),
        ),
        countByResponsible: jest.fn((query: KpiTaskFactQuery) =>
            fail(() => {
                const counts = new Map<number, number>();
                for (const row of factsOfQuery(rows, query)) {
                    if (row.responsibleId === null) continue;
                    counts.set(
                        row.responsibleId,
                        (counts.get(row.responsibleId) ?? 0) + 1,
                    );
                }
                return counts;
            }),
        ),
    };
    const syncs = {
        find: jest.fn(() =>
            options.syncError
                ? Promise.reject(options.syncError)
                : Promise.resolve(
                      options.sync === undefined ? readySync() : options.sync,
                  ),
        ),
    };
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve({
                mode: options.mode ?? REPORT_TASK_STORE_MODE.off,
                refreshIntervalMin: options.intervalMin ?? 15,
            }),
        ),
    };
    const portals = {
        requirePortalId: jest.fn(() => Promise.resolve(STORE_PORTAL_ID)),
    };
    const entry = {
        refresh: jest.fn(() =>
            Promise.resolve(
                options.entry ?? {
                    ok: true,
                    deltaAt: new Date('2026-12-23T07:00:00Z'),
                    reason: null,
                },
            ),
        ),
    };
    const logger = {
        log: jest.fn<void, [string]>(),
        warn: jest.fn<void, [string]>(),
    };
    const targets: KpiTaskStoreTarget[] = [];
    const source: KpiTaskStoreSourcePort = {
        begin: target => {
            targets.push(target);
            return new KpiTaskStoreRun(
                { settings, portals, syncs, facts, entry, logger },
                target,
            );
        },
    };
    /** Строки журнала одной строкой (предупреждения и обычные). */
    const lines = (): string[] =>
        [...logger.log.mock.calls, ...logger.warn.mock.calls].map(
            ([line]) => line,
        );
    return {
        source,
        facts,
        syncs,
        settings,
        entry,
        logger,
        targets,
        lines,
    };
}
