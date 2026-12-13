import type { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import type { IBXTaskHistoryListRequest } from '@lib/bitrix/domain/tasks/task/interface/task-history.interface';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import type { DigestCacheEntry } from '../cache/digest-partition-cache.service';
import { buildDigestTaskHistoryKey } from '../cache/digest-cache-key.util';
import { KPI_DIGEST_CACHE_GROUPS } from '../constants/digest.const';
import {
    KPI_DIGEST_TASK_HISTORY_BATCH_CONTEXT,
    KPI_DIGEST_TASK_HISTORY_BATCH_SIZE,
    KPI_DIGEST_TASK_HISTORY_CALLS_CAP,
    KPI_DIGEST_TASK_HISTORY_TTL_SECONDS,
} from '../constants/digest-tasks.const';
import { digestTaskHistoryEventsOf } from '../lib/digest-task-candidate.mapper';
import type { DigestTaskHistoryEvent } from '../types/digest-tasks.type';

/**
 * Инстанс Битрикса для истории задач: пакетный `tasks.task.history.list`
 * (обёртка библиотеки) и отправка батча — того же инстанса.
 */
export interface DigestTaskHistoryBitrix {
    batch: {
        task: {
            historyList(
                cmdCode: string,
                request: IBXTaskHistoryListRequest,
            ): unknown;
        };
    };
    api: Pick<BitrixBaseApi, 'callBatchWithConcurrency'>;
}

/** Кэш истории (пакетное чтение и запись) — DigestPartitionCacheService. */
export interface DigestTaskHistoryCache {
    getMany<T>(domain: string, keys: readonly string[]): Promise<(T | null)[]>;
    setMany(
        domain: string,
        entries: readonly DigestCacheEntry[],
    ): Promise<void>;
}

/** Чья история нужна: задача и момент её последнего изменения (ключ кэша). */
export interface DigestTaskHistoryTarget {
    taskId: number;
    changedAt: number | null;
}

export interface DigestTaskHistoryResult {
    /** taskId → события срока и статуса (прочитанные и из кэша). */
    events: Map<number, DigestTaskHistoryEvent[]>;
    /** Задачи, чью историю не прочитали из-за предохранителя. */
    missing: Set<number>;
    /** Вызовов истории, ушедших в Битрикс (страницы-продолжения — тоже). */
    calls: number;
    /** Историй, взятых из кэша. */
    cached: number;
}

/** Чтение одной истории: страница и накопленные события. */
interface HistoryJob extends DigestTaskHistoryTarget {
    page: number;
    start: number | undefined;
    events: DigestTaskHistoryEvent[];
}

const historyCmdKey = (job: HistoryJob): string =>
    `hist_${job.taskId}_${job.page}`;

/**
 * Продолжения команд батча: `result_next` в рантайме — словарь по ключу
 * команды (или пустой массив), типы интерфейса неточны — читаем через
 * unknown.
 */
function nextStartsOf(
    results: readonly IBitrixBatchResponseResult[],
): Record<string, number> {
    const next: Record<string, number> = {};
    for (const chunk of results) {
        const raw: unknown = chunk?.result_next;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        for (const [key, value] of Object.entries(raw)) {
            const start = Number(value);
            if (Number.isFinite(start) && start > 0) next[key] = start;
        }
    }
    return next;
}

/**
 * История задач для дайджеста: `tasks.task.history.list` по одной задаче на
 * команду, пачками по 50 — один HTTP-батч за раз (`callBatchWithConcurrency(1,
 * { strict })` + контроль полноты: пропавшая команда — исключение). Есть
 * продолжение (`next`) — дочитывается следующими пачками. Хранятся только
 * события срока и статуса.
 *
 * Кэш: ключ — id задачи + момент её изменения (поменялась — новый ключ),
 * TTL 30 суток, своя группа. Предохранитель — не больше `callsCap` вызовов
 * за подсчёт: остаток помечается `missing` (без тихой обрезки), прочитанное
 * сохраняется в кэш — следующий подсчёт продолжит с остатка.
 *
 * НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class DigestTaskHistoryReader {
    constructor(
        private readonly bitrix: DigestTaskHistoryBitrix,
        private readonly cache: DigestTaskHistoryCache,
        private readonly domain: string,
        private readonly logger: Logger,
        private readonly callsCap: number = KPI_DIGEST_TASK_HISTORY_CALLS_CAP,
    ) {}

    async read(
        targets: readonly DigestTaskHistoryTarget[],
    ): Promise<DigestTaskHistoryResult> {
        const unique = [
            ...new Map(targets.map(target => [target.taskId, target])).values(),
        ];
        const events = new Map<number, DigestTaskHistoryEvent[]>();
        const hits = await this.readCache(unique);
        let pending: HistoryJob[] = [];
        unique.forEach((target, index) => {
            const hit = hits[index];
            if (hit) events.set(target.taskId, hit);
            else
                pending.push({
                    ...target,
                    page: 0,
                    start: undefined,
                    events: [],
                });
        });
        const cached = events.size;

        const missing = new Set<number>();
        const done: HistoryJob[] = [];
        let calls = 0;
        while (pending.length) {
            const budget = this.callsCap - calls;
            if (budget <= 0) {
                for (const job of pending) missing.add(job.taskId);
                break;
            }
            const size = Math.min(KPI_DIGEST_TASK_HISTORY_BATCH_SIZE, budget);
            const round = pending.slice(0, size);
            const continued = await this.fetchRound(round);
            calls += round.length;
            done.push(...continued.done);
            // Продолжения — первыми: начатая история дочитывается раньше новых.
            pending = [...continued.again, ...pending.slice(size)];
        }

        for (const job of done) events.set(job.taskId, job.events);
        await this.writeCache(done);
        if (missing.size) {
            this.logger.warn(
                `[${this.domain}] история задач: предохранитель ${this.callsCap} ` +
                    `вызовов — не прочитано ${missing.size} задач, «С утра» и ` +
                    '«Хоть раз» занижены',
            );
        }
        return { events, missing, calls, cached };
    }

    /** Одна пачка (≤ 50 команд) одним HTTP-батчем. */
    private async fetchRound(
        round: readonly HistoryJob[],
    ): Promise<{ done: HistoryJob[]; again: HistoryJob[] }> {
        for (const job of round) {
            this.bitrix.batch.task.historyList(historyCmdKey(job), {
                taskId: job.taskId,
                ...(job.start !== undefined ? { start: job.start } : {}),
            });
        }
        const results = await this.bitrix.api.callBatchWithConcurrency(1, {
            strict: true,
        });
        const merged = mergeBatchResults(results);
        assertBatchComplete(
            merged,
            round.map(historyCmdKey),
            KPI_DIGEST_TASK_HISTORY_BATCH_CONTEXT,
        );
        const next = nextStartsOf(results);
        const done: HistoryJob[] = [];
        const again: HistoryJob[] = [];
        for (const job of round) {
            const key = historyCmdKey(job);
            const page: HistoryJob = {
                ...job,
                events: [
                    ...job.events,
                    ...digestTaskHistoryEventsOf(merged.result[key]),
                ],
            };
            const start = next[key];
            if (start !== undefined && start > (job.start ?? 0)) {
                again.push({ ...page, page: job.page + 1, start });
            } else {
                done.push(page);
            }
        }
        return { done, again };
    }

    /** Кэш недоступен — все промахи (история прочитается из Битрикса). */
    private async readCache(
        targets: readonly DigestTaskHistoryTarget[],
    ): Promise<(DigestTaskHistoryEvent[] | null)[]> {
        try {
            return await this.cache.getMany<DigestTaskHistoryEvent[]>(
                this.domain,
                targets.map(target =>
                    buildDigestTaskHistoryKey(target.taskId, target.changedAt),
                ),
            );
        } catch (error) {
            this.logger.warn(
                `[${this.domain}] кэш истории задач не прочитан: ${
                    (error as Error).message
                }`,
            );
            return targets.map(() => null);
        }
    }

    private async writeCache(jobs: readonly HistoryJob[]): Promise<void> {
        if (!jobs.length) return;
        await this.cache.setMany(
            this.domain,
            jobs.map(job => ({
                key: buildDigestTaskHistoryKey(job.taskId, job.changedAt),
                data: job.events,
                ttlSeconds: KPI_DIGEST_TASK_HISTORY_TTL_SECONDS,
                group: KPI_DIGEST_CACHE_GROUPS.TASK_HISTORY,
            })),
        );
    }
}
