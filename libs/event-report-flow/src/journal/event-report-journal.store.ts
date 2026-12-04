import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { EnumEventFlowStatus } from '../status/event-flow-operation.dto';
import {
    EVENT_REPORT_JOURNAL_LIST_LIMIT,
    EVENT_REPORT_JOURNAL_MAX_RETRIES,
    EVENT_REPORT_JOURNAL_TTL_MS,
    EVENT_REPORT_JOURNAL_TTL_SECONDS,
    JOURNAL_FAILED_DOMAINS_KEY,
    journalEntryKey,
    journalFailedKey,
} from './event-report-journal.const';
import {
    EventReportJournalDraft,
    EventReportJournalEntry,
    EventReportJournalFailure,
    EventReportJournalRetry,
} from './event-report-journal.types';

const parseEntry = (raw: string | null): EventReportJournalEntry | null => {
    if (!raw) return null;
    try {
        const entry = JSON.parse(raw) as EventReportJournalEntry;
        return typeof entry?.domain === 'string' &&
            typeof entry?.operationId === 'string'
            ? entry
            : null;
    } catch {
        return null;
    }
};

/** Поля записи при приёме — без итога и повторов (их ведёт журнал). */
const draftOf = (draft: EventReportJournalDraft): EventReportJournalDraft => ({
    domain: draft.domain,
    operationId: draft.operationId,
    receivedAt: draft.receivedAt,
    dto: draft.dto,
    sender: draft.sender,
    client: draft.client,
    summary: draft.summary,
    lockSubject: draft.lockSubject,
});

/**
 * Журнал отчётов «Звонков» в Redis: каждый принятый отчёт с телом, итогом
 * и повторами хранится 3 дня (EVENT_REPORT_JOURNAL_TTL_SECONDS), упавшие —
 * ещё и в индексе по порталу (sorted set по времени падения, обрезается
 * той же выдержкой). Пишет event-sales (приём, воркер), читает и повторяет
 * админка.
 *
 * Запись не роняет отчёт: сбой Redis — предупреждение в журнал сервера,
 * отчёт идёт дальше. Чтение для админки ошибки отдаёт как есть.
 *
 * Запись — чтение-изменение-запись одного ключа. Гонок нет по порядку
 * шагов: итог попытки воркер пишет ДО статуса операции, а повтор
 * возможен только после статуса `failed`.
 */
@Injectable()
export class EventReportJournalStore {
    private readonly logger = new Logger(EventReportJournalStore.name);

    constructor(private readonly redis: RedisService) {}

    async read(
        domain: string,
        operationId: string,
    ): Promise<EventReportJournalEntry | null> {
        return parseEntry(
            await this.redis
                .getClient()
                .get(journalEntryKey(domain, operationId)),
        );
    }

    /**
     * Отчёты с ошибкой за 3 дня — новые сверху. Без домена — по всем
     * порталам. Повторённые и уже выполненные остаются в списке: строка
     * показывает итог последнего повтора.
     */
    async listFailed(
        domain?: string,
        now: Date = new Date(),
    ): Promise<EventReportJournalEntry[]> {
        const client = this.redis.getClient();
        const floor = now.getTime() - EVENT_REPORT_JOURNAL_TTL_MS;
        const domains = domain
            ? [domain]
            : await client.zrevrangebyscore(
                  JOURNAL_FAILED_DOMAINS_KEY,
                  '+inf',
                  floor,
              );
        const keys: string[] = [];
        for (const portal of domains) {
            const operationIds = await client.zrevrangebyscore(
                journalFailedKey(portal),
                '+inf',
                floor,
                'LIMIT',
                0,
                EVENT_REPORT_JOURNAL_LIST_LIMIT,
            );
            keys.push(...operationIds.map(id => journalEntryKey(portal, id)));
        }
        if (!keys.length) return [];
        const entries = (await client.mget(...keys))
            .map(parseEntry)
            .filter((entry): entry is EventReportJournalEntry => !!entry);
        return entries
            .sort((a, b) =>
                (b.lastFailure?.at ?? '').localeCompare(
                    a.lastFailure?.at ?? '',
                ),
            )
            .slice(0, EVENT_REPORT_JOURNAL_LIST_LIMIT);
    }

    /**
     * Отчёт встал в очередь: первая отправка — новая запись, повтор того же
     * operationId — итог «в очереди» и строка повтора.
     */
    async recordQueued(
        draft: EventReportJournalDraft,
        queuedAt: string,
        retry: EventReportJournalRetry | null,
    ): Promise<void> {
        await this.safely(
            'приём',
            draft.domain,
            draft.operationId,
            async () => {
                const existing = await this.read(
                    draft.domain,
                    draft.operationId,
                );
                const retries = [
                    ...(existing?.retries ?? []),
                    ...(retry ? [retry] : []),
                ].slice(-EVENT_REPORT_JOURNAL_MAX_RETRIES);
                const outcome = {
                    status: EnumEventFlowStatus.QUEUED,
                    at: queuedAt,
                    startedAt: null,
                };
                await this.write(
                    existing
                        ? { ...existing, outcome, retries }
                        : {
                              ...draftOf(draft),
                              outcome,
                              lastFailure: null,
                              retries,
                          },
                );
            },
        );
    }

    /** Воркер взял попытку в работу. */
    async markRunning(
        domain: string,
        operationId: string,
        startedAt: string,
    ): Promise<void> {
        await this.safely('начало', domain, operationId, () =>
            this.update(domain, operationId, entry => ({
                ...entry,
                outcome: {
                    status: EnumEventFlowStatus.RUNNING,
                    at: startedAt,
                    startedAt,
                },
            })),
        );
    }

    /** Попытка выполнена. */
    async markDone(
        domain: string,
        operationId: string,
        finishedAt: string,
    ): Promise<void> {
        await this.safely('итог', domain, operationId, () =>
            this.update(domain, operationId, entry => ({
                ...entry,
                outcome: {
                    ...entry.outcome,
                    status: EnumEventFlowStatus.DONE,
                    at: finishedAt,
                },
            })),
        );
    }

    /** Попытка упала: итог, причина и строка в индексе упавших портала. */
    async markFailed(
        domain: string,
        operationId: string,
        failure: EventReportJournalFailure,
    ): Promise<void> {
        await this.safely('сбой', domain, operationId, async () => {
            const updated = await this.update(domain, operationId, entry => ({
                ...entry,
                outcome: {
                    ...entry.outcome,
                    status: EnumEventFlowStatus.FAILED,
                    at: failure.at,
                },
                lastFailure: failure,
            }));
            if (updated)
                await this.indexFailed(domain, operationId, failure.at);
        });
    }

    private async update(
        domain: string,
        operationId: string,
        change: (entry: EventReportJournalEntry) => EventReportJournalEntry,
    ): Promise<EventReportJournalEntry | null> {
        const entry = await this.read(domain, operationId);
        if (!entry) {
            this.logger.warn(
                `журнал отчёта: записи ${operationId} (${domain}) нет — ` +
                    'приём не записался или срок хранения вышел',
            );
            return null;
        }
        const next = change(entry);
        await this.write(next);
        return next;
    }

    /** Каждое событие продлевает запись на 3 дня. */
    private async write(entry: EventReportJournalEntry): Promise<void> {
        await this.redis
            .getClient()
            .set(
                journalEntryKey(entry.domain, entry.operationId),
                JSON.stringify(entry),
                'EX',
                EVENT_REPORT_JOURNAL_TTL_SECONDS,
            );
    }

    /**
     * Индекс упавших: балл — время падения; всё старше 3 дней срезается при
     * каждой записи, а сам ключ живёт 3 дня с последнего падения — без
     * вечного роста.
     */
    private async indexFailed(
        domain: string,
        operationId: string,
        failedAt: string,
    ): Promise<void> {
        const client = this.redis.getClient();
        const score = Date.parse(failedAt) || Date.now();
        const floor = score - EVENT_REPORT_JOURNAL_TTL_MS;
        for (const [key, member] of [
            [journalFailedKey(domain), operationId],
            [JOURNAL_FAILED_DOMAINS_KEY, domain],
        ] as const) {
            await client.zadd(key, score, member);
            await client.zremrangebyscore(key, '-inf', floor);
            await client.expire(key, EVENT_REPORT_JOURNAL_TTL_SECONDS);
        }
    }

    private async safely(
        step: string,
        domain: string,
        operationId: string,
        run: () => Promise<unknown>,
    ): Promise<void> {
        try {
            await run();
        } catch (error) {
            this.logger.warn(
                `журнал отчёта ${operationId} (${domain}): ${step} не записан — ` +
                    `отчёт идёт дальше (${String(error)})`,
            );
        }
    }
}
