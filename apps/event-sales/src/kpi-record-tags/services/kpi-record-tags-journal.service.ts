import { Injectable, Logger } from '@nestjs/common';
import { AppCacheService } from '@lib/app-cache';
import {
    KPI_RECORD_TAGS_JOURNAL,
    KPI_RECORD_TAGS_LOG_TAG,
    type KpiRecordDealSync,
    type KpiRecordList,
    type KpiRecordTagsRole,
} from '../kpi-record-tags.const';

/** Одна правка признаков записи. */
export interface KpiRecordTagsJournalEntry {
    /** Когда (ISO). */
    readonly at: string;
    readonly by: {
        readonly id: number;
        readonly name: string | null;
        readonly role: KpiRecordTagsRole;
    };
    /** Ответственный записи. */
    readonly responsibleId: number | null;
    readonly kpiElementId: number;
    readonly historyElementId: number | null;
    readonly uniqElementIds: readonly number[];
    readonly eventDate: string | null;
    readonly before: readonly string[];
    readonly after: readonly string[];
    /** Источники продажи до и после (финал «Продажа»). */
    readonly saleSource: {
        before: readonly string[];
        after: readonly string[];
    } | null;
    /** Строк хранилища обновлено. */
    readonly storeUpdated: number;
    /** Строки, которые не прочитались или не записались. */
    readonly failedRows: readonly {
        readonly list: KpiRecordList;
        readonly elementId: number | null;
        readonly error: string;
    }[];
    /** Поле сделки «Источник продажи»: что с ним стало. */
    readonly dealSync: KpiRecordDealSync;
}

interface KpiRecordTagsJournal {
    entries: KpiRecordTagsJournalEntry[];
}

/**
 * Журнал правок «Изменить признаки» (решение владельца 21.12.2026, без
 * уведомлений): центральный кэш — app `kpi-record-tags`, ключ — id записи
 * KPI, группа — месяц события, ~400 дней; виден в админке (кэш
 * приложений). Плюс строка журнала приложения с меткой. Сбой записи
 * журнала правку не отменяет.
 */
@Injectable()
export class KpiRecordTagsJournalService {
    private readonly logger = new Logger(KpiRecordTagsJournalService.name);

    constructor(private readonly appCache: AppCacheService) {}

    async append(
        domain: string,
        group: string | null,
        entry: KpiRecordTagsJournalEntry,
    ): Promise<void> {
        this.logger.log(
            `${KPI_RECORD_TAGS_LOG_TAG} ${domain} запись ${entry.kpiElementId}: ` +
                `${entry.by.role} ${entry.by.id} — ` +
                `[${entry.before.join(', ')}] → [${entry.after.join(', ')}]`,
        );
        const ref = {
            app: KPI_RECORD_TAGS_JOURNAL.app,
            domain,
            key: String(entry.kpiElementId),
        };
        try {
            const stored = await this.appCache.get<KpiRecordTagsJournal>(ref);
            const entries = [...(stored?.entries ?? []), entry].slice(
                -KPI_RECORD_TAGS_JOURNAL.maxEntries,
            );
            await this.appCache.set({
                ...ref,
                ...(group ? { group } : {}),
                data: { entries },
                ttlSeconds: KPI_RECORD_TAGS_JOURNAL.ttlSeconds,
            });
        } catch (error) {
            this.logger.warn(
                `${KPI_RECORD_TAGS_LOG_TAG} журнал ${domain}:${entry.kpiElementId} ` +
                    `не записан: ${(error as Error).message}`,
            );
        }
    }
}
