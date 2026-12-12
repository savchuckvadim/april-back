/**
 * Числа по задачам дня из строк партиции и отбор строк для списка за
 * числом — одна таблица правил «колонка/разбивка → попадает ли строка»:
 * число в дайджесте и длина списка за ним не могут разойтись. Чистые
 * функции.
 */
import type {
    KpiDigestTaskMetric,
    KpiDigestTaskPart,
} from '../constants/digest-tasks.const';
import type { KpiDigestTasksCountersDto } from '../dto/digest-tasks.dto';
import type {
    DigestTaskRow,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';

type RowRule = (row: DigestTaskRow) => boolean;

/** Колонка → попадает ли строка. */
export const DIGEST_TASK_METRIC_RULES: Readonly<
    Record<KpiDigestTaskMetric, RowRule>
> = {
    morning: row => row.morning,
    ever: row => row.ever,
    now: row => row.now,
    closed: row => row.closedInDay,
};

/** Разбивка → попадает ли строка. */
export const DIGEST_TASK_PART_RULES: Readonly<
    Record<KpiDigestTaskPart, RowRule>
> = {
    'morning:night': row => row.morningNight,
    'ever:morning': row => row.everKind === 'morning',
    'ever:addedCreated': row => row.everKind === 'addedCreated',
    'ever:addedMovedIn': row => row.everKind === 'addedMovedIn',
    'ever:beforeStart': row => row.everKind === 'beforeStart',
    'ever:movedAway': row => row.movedAway,
    'now:closedInDay': row => row.nowKind === 'closedInDay',
    'now:closedLater': row => row.nowKind === 'closedLater',
    'now:open': row => row.nowKind === 'open',
    'closed:inDay': row => row.closedKind === 'inDay',
    'closed:overdue': row => row.closedKind === 'overdue',
    'closed:future': row => row.closedKind === 'future',
    'closed:noDeadline': row => row.closedKind === 'noDeadline',
};

/** Разбивка относится к колонке: `ever:addedCreated` — к `ever`. */
export const isDigestTaskPartOf = (
    metric: KpiDigestTaskMetric,
    part: KpiDigestTaskPart,
): boolean => part.startsWith(`${metric}:`);

/** Строки колонки (и разбивки, если задана). */
export function selectDigestTaskRows(
    rows: readonly DigestTaskRow[],
    metric: KpiDigestTaskMetric,
    part?: KpiDigestTaskPart,
): DigestTaskRow[] {
    const inMetric = DIGEST_TASK_METRIC_RULES[metric];
    const inPart = part ? DIGEST_TASK_PART_RULES[part] : undefined;
    return rows.filter(row => inMetric(row) && (!inPart || inPart(row)));
}

const countBy = (rows: readonly DigestTaskRow[], rule: RowRule): number =>
    rows.reduce((count, row) => count + (rule(row) ? 1 : 0), 0);

/** Числа сотрудника из его партиции. */
export function countDigestTasks(
    partition: Pick<DigestTasksUserPartition, 'rows' | 'morningKnown'>,
): KpiDigestTasksCountersDto {
    const { rows } = partition;
    const metric = (code: KpiDigestTaskMetric): number =>
        countBy(rows, DIGEST_TASK_METRIC_RULES[code]);
    const part = (code: KpiDigestTaskPart): number =>
        countBy(rows, DIGEST_TASK_PART_RULES[code]);
    return {
        morning: partition.morningKnown
            ? { total: metric('morning'), night: part('morning:night') }
            : null,
        ever: {
            total: metric('ever'),
            morning: part('ever:morning'),
            addedCreated: part('ever:addedCreated'),
            addedMovedIn: part('ever:addedMovedIn'),
            beforeStart: part('ever:beforeStart'),
            movedAway: part('ever:movedAway'),
        },
        now: {
            total: metric('now'),
            closedInDay: part('now:closedInDay'),
            closedLater: part('now:closedLater'),
            open: part('now:open'),
        },
        closed: {
            total: metric('closed'),
            inDay: part('closed:inDay'),
            overdue: part('closed:overdue'),
            future: part('closed:future'),
            noDeadline: part('closed:noDeadline'),
        },
    };
}

/**
 * Сводка — сумма по сотрудникам. «С утра» — null, если хоть у одного
 * сотрудника оно ещё не определено (частичная сумма вводила бы в
 * заблуждение).
 */
export function sumDigestTasks(
    partitions: readonly Pick<
        DigestTasksUserPartition,
        'rows' | 'morningKnown'
    >[],
): KpiDigestTasksCountersDto {
    return countDigestTasks({
        rows: partitions.flatMap(partition => partition.rows),
        morningKnown: partitions.every(partition => partition.morningKnown),
    });
}
