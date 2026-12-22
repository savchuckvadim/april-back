/**
 * Пороги свежести частей сегодняшнего дня при открытии человеком. Чистые
 * функции: что из кэша берётся «как есть», а что пересобирается.
 */
import {
    KPI_DIGEST_COPY_MAX_AGE_INTERVALS,
    KPI_DIGEST_BUILD_MARGIN_MS,
    KPI_DIGEST_COPY_MIN_MAX_AGE_MS,
} from '../constants/digest-refresh.const';
import { KPI_DIGEST_OPEN_DAY_TTL_SECONDS } from '../constants/digest.const';
import { KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS } from '../constants/digest-tasks.const';

const MINUTE_MS = 60 * 1000;

/** Предельный возраст копии при живом фоне (интервал — минуты). */
export const digestCopyMaxAgeMs = (intervalMin: number): number =>
    Math.max(
        KPI_DIGEST_COPY_MAX_AGE_INTERVALS * intervalMin * MINUTE_MS,
        KPI_DIGEST_COPY_MIN_MAX_AGE_MS,
    );

/** Порог «собрано раньше — пересобрать» для частей дня и для задач. */
export interface DigestFreshSince {
    parts: number | undefined;
    tasks: number | undefined;
}

/**
 * Закрытый день — без порога. Открытый: с копией (живой фон) обе группы по
 * предельному возрасту; без неё — как у обычных TTL (части дня и задачи
 * отдельно) плюс запас на длительность сборки: метки сборки — её начало, а
 * TTL записи в кэше — от конца, поэтому свежую запись соседа не отвергаем.
 */
export function digestFreshSince(input: {
    closedDay: boolean;
    nowMs: number;
    keepToday: boolean;
    copyMaxAgeMs?: number;
}): DigestFreshSince {
    if (input.closedDay) return { parts: undefined, tasks: undefined };
    if (input.keepToday) {
        const since =
            input.copyMaxAgeMs === undefined
                ? undefined
                : input.nowMs - input.copyMaxAgeMs;
        return { parts: since, tasks: since };
    }
    return {
        parts:
            input.nowMs -
            KPI_DIGEST_OPEN_DAY_TTL_SECONDS * 1000 -
            KPI_DIGEST_BUILD_MARGIN_MS,
        tasks:
            input.nowMs -
            KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS * 1000 -
            KPI_DIGEST_BUILD_MARGIN_MS,
    };
}
