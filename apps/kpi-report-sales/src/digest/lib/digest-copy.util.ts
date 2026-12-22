/**
 * Готовая копия в строке «[digest]»: сколько частей ответа взято из кэша без
 * сборки и сколько им лет. Чистые функции.
 */
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import { earliestBuiltAt } from './digest-built-at.util';
import type { DigestDayPartitions } from '../use-cases/digest-day-partitions.loader';
import type { DigestTasksDay } from '../types/digest-tasks.type';
import type { DigestCopyInfo } from '../types/digest-timings.type';

interface CopyPart {
    builtAt: string | null | undefined;
    cached: boolean;
}

/** Общие части дня (записи, план, звонки, презентации) — те, что есть в ответе. */
function dayParts(parts: DigestDayPartitions): CopyPart[] {
    const { sources } = parts;
    const cached = (source: string) => source === KPI_DIGEST_SOURCES.cache;
    const list: CopyPart[] = [
        { builtAt: parts.day.builtAt, cached: cached(sources.day) },
        { builtAt: parts.planned.builtAt, cached: cached(sources.planned) },
    ];
    if (parts.calls) {
        list.push({
            builtAt: parts.calls.builtAt,
            cached: cached(sources.calls),
        });
    }
    if (parts.presentations) {
        list.push({
            builtAt: parts.presentations.builtAt,
            cached: cached(sources.presentations),
        });
    }
    return list;
}

/**
 * Партиции задач сотрудников: собранные до начала этой генерации — из
 * копии (собранные в ней получают момент её начала).
 */
function taskParts(tasks: DigestTasksDay | null, startedAt: number) {
    return Object.values(tasks?.byUser ?? {}).map(
        (partition): CopyPart => ({
            builtAt: partition.computedAt,
            cached: Date.parse(partition.computedAt) < startedAt,
        }),
    );
}

interface CopyInput {
    parts: DigestDayPartitions;
    tasks: DigestTasksDay | null;
    /** Начало генерации, мс. */
    startedAt: number;
}

const allParts = (input: CopyInput): CopyPart[] => [
    ...dayParts(input.parts),
    ...taskParts(input.tasks, input.startedAt),
];

/**
 * «Данные на»: самое раннее время сборки среди частей, взятых из кэша
 * (собранных до начала генерации — тот же признак, что у «готовой копии» в
 * журнале). Собранные в этом запросе не учитываются; из кэша ничего — null.
 */
export function digestCopyAsOf(input: CopyInput): string | null {
    return earliestBuiltAt(
        allParts(input)
            .filter(part => part.cached)
            .map(part => part.builtAt),
    );
}

export function digestCopyInfo(
    input: CopyInput & {
        /** «Сейчас», мс. */
        nowMs: number;
    },
): DigestCopyInfo {
    const all = allParts(input);
    const cached = all.filter(part => part.cached);
    const builtMs = cached
        .map(part => Date.parse(part.builtAt ?? ''))
        .filter(Number.isFinite);
    return {
        parts: all.length,
        fromCache: cached.length,
        oldestAgeMs: builtMs.length
            ? Math.max(0, input.nowMs - Math.min(...builtMs))
            : null,
    };
}
