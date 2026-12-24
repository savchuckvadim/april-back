import type { Logger } from '@nestjs/common';
import { runAsInteractive } from '@lib/core/call-context';
import type { KpiTasksBitrix } from '../../report';
import { reportTaskRowsOf } from '../../report/lib/report-tasks-overdue.util';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import { buildDigestTaskTextKey } from '../cache/digest-cache-key.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    KPI_DIGEST_TASK_TEXT_SELECT,
    KPI_DIGEST_TASK_TEXT_TTL_SECONDS,
    KPI_DIGEST_TASK_TEXTS_BATCH_CONTEXT,
    KPI_DIGEST_TASK_TEXTS_CALL_SOURCE,
    KPI_DIGEST_TASK_TEXTS_CHUNK,
} from '../constants/digest-tasks.const';
import {
    digestTaskTextOf,
    type DigestTaskText,
} from '../lib/digest-task-candidate.mapper';

/** Кэш названий: пакетное чтение и запись только в Redis. */
export type DigestTaskTextsCache = Pick<
    DigestPartitionCacheService,
    'getMany' | 'setVolatileMany'
>;

/** Без total: Битрикс не считает общее число. */
const NO_TOTAL_START = -1;

const commandKey = (index: number): string => `task_texts_${index}`;

/**
 * Названия и привязки CRM задач страницы списка за числом, когда задачи дня
 * собраны из базы (тексты клиента в базе не храним): сначала кэш (Redis,
 * сутки), промахи — `tasks.task.list` по `ID: [...]` (до 50 номеров на
 * команду) одной strict-пачкой интерактивом — человек ждёт список.
 * Задачи, которых Битрикс не отдал (удалена, нет доступа), в карте нет.
 * НЕ Injectable: инстанс Битрикса — параметр конструктора.
 */
export class DigestTaskTextsReader {
    constructor(
        private readonly bitrix: KpiTasksBitrix,
        private readonly cache: DigestTaskTextsCache,
        private readonly domain: string,
        private readonly logger: Pick<Logger, 'warn'>,
    ) {}

    async read(
        taskIds: readonly number[],
    ): Promise<Map<number, DigestTaskText>> {
        const ids = [...new Set(taskIds)];
        const texts = new Map<number, DigestTaskText>();
        if (!ids.length) return texts;
        const hits = await this.cache
            .getMany<DigestTaskText>(
                this.domain,
                ids.map(buildDigestTaskTextKey),
            )
            .catch((error: Error) => {
                this.logger.warn(
                    `[${this.domain}] названия задач не прочитаны из кэша: ${error.message}`,
                );
                return ids.map(() => null);
            });
        const missing: number[] = [];
        ids.forEach((id, index) => {
            const hit = hits[index];
            if (hit) texts.set(id, hit);
            else missing.push(id);
        });
        if (!missing.length) return texts;
        const fetched = await runAsInteractive(
            KPI_DIGEST_TASK_TEXTS_CALL_SOURCE,
            () => this.fetch(missing),
        );
        for (const [id, text] of fetched) texts.set(id, text);
        await this.cache.setVolatileMany(
            this.domain,
            [...fetched].map(([id, text]) => ({
                key: buildDigestTaskTextKey(id),
                data: text,
                ttlSeconds: KPI_DIGEST_TASK_TEXT_TTL_SECONDS,
            })),
        );
        return texts;
    }

    /** Одна strict-пачка: команда на каждые 50 номеров. */
    private async fetch(
        ids: readonly number[],
    ): Promise<Map<number, DigestTaskText>> {
        const keys: string[] = [];
        for (let i = 0; i < ids.length; i += KPI_DIGEST_TASK_TEXTS_CHUNK) {
            const key = commandKey(keys.length);
            keys.push(key);
            this.bitrix.batch.task.getList(
                key,
                { ID: ids.slice(i, i + KPI_DIGEST_TASK_TEXTS_CHUNK) },
                [...KPI_DIGEST_TASK_TEXT_SELECT],
                { id: 'asc' },
                NO_TOTAL_START,
            );
        }
        const merged = mergeBatchResults(
            await this.bitrix.api.callBatchWithConcurrency(1, { strict: true }),
        );
        assertBatchComplete(merged, keys, KPI_DIGEST_TASK_TEXTS_BATCH_CONTEXT);
        const wanted = new Set(ids);
        const texts = new Map<number, DigestTaskText>();
        for (const key of keys) {
            for (const row of reportTaskRowsOf(merged.result[key])) {
                const parsed = digestTaskTextOf(row);
                if (parsed && wanted.has(parsed.id)) {
                    texts.set(parsed.id, parsed.text);
                }
            }
        }
        return texts;
    }
}
