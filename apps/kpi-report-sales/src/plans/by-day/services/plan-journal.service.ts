import { Injectable, Logger } from '@nestjs/common';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_LOCK_TTL_MS,
    planMirrorLockKey,
} from '../constants/plan-days.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    journalDraftRecord,
    journalEntriesOf,
    journalRowDrafts,
    type PlanJournalItem,
} from '../domain/plan-journal.util';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import {
    PlanJournalRepository,
    PlanJournalRowGoneError,
    type PlanJournalRow,
} from './plan-journal.repository';
import { PlanLockService } from './plan-lock.service';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Журнал сохранений старым окном планов (`targets/save`, а при
 * выключенной настройке — и смены периода в конфиге): запись и
 * применение. Запись — одна строка на сохранение (сотрудник × показатель →
 * значение, период задания плана на момент сохранения). Применение — при
 * включённой настройке, до расчёта и до зеркала, ПОД ЗАМКОМ ЗЕРКАЛА
 * портала: каждая строка → личные нормы (`journalRowDrafts`), нормы
 * строки и её удаление — одной транзакцией; строка, которую применить не
 * удалось, остаётся до следующего раза и не мешает остальным (одна тревога
 * на применение). Затем сброс кэша расчёта.
 *
 * Запрос берёт замок зеркала одной попыткой; занят — расчёт этого запроса
 * идёт без журнала, его применит задача зеркала (держит замок и применяет
 * журнал первой). Без bitrix-состояния.
 */
@Injectable()
export class PlanJournalService {
    private readonly logger = new Logger(PlanJournalService.name);

    constructor(
        private readonly journal: PlanJournalRepository,
        private readonly norms: PlanDaysRepository,
        private readonly config: PlansConfigService,
        private readonly locks: PlanLockService,
        private readonly cache: PlanDaysCacheService,
    ) {}

    /**
     * Записать сохранение; пустое (нет изменений) — ничего. Период — из
     * конфига планов на момент записи.
     */
    async record(
        domain: string,
        portalId: bigint,
        items: readonly PlanJournalItem[],
        savedBy: number | null,
        savedAt: Date = new Date(),
    ): Promise<void> {
        if (!items.length) return;
        const config = await this.config.getConfig(domain);
        await this.journal.append(portalId, domain, {
            savedAt: savedAt.toISOString(),
            savedBy,
            entries: journalEntriesOf(items, config.indicators),
        });
    }

    /**
     * Применить ждущие записи под замком зеркала — одна попытка взять
     * замок. Возвращает число созданных норм; замок занят — null.
     */
    async applyPending(
        domain: string,
        portalId: bigint,
    ): Promise<number | null> {
        if (!(await this.journal.hasPending(portalId))) return 0;
        const lock = await this.locks.acquire(
            planMirrorLockKey(domain),
            PLAN_MIRROR_LOCK_TTL_MS,
        );
        if (!lock) {
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: журнал сохранений ждёт — замок зеркала занят, применит задача зеркала`,
            );
            return null;
        }
        try {
            return await this.applyHeld(domain, portalId);
        } finally {
            await this.locks.release(lock);
        }
    }

    /**
     * Применить журнал под УЖЕ взятым замком зеркала (задача зеркала):
     * строка за строкой, каждая видит нормы базы и предыдущих строк.
     * Строку уже применил другой процесс (у этого истёк замок) — её
     * транзакция откатилась; дальше не идём: остальное применяет он, а
     * нормы, которые он создал, этот процесс не видит. Без тревоги.
     */
    async applyHeld(domain: string, portalId: bigint): Promise<number> {
        const rows = await this.journal.list(portalId);
        if (!rows.length) return 0;
        const known: PlanNormRecord[] = await this.norms.listNorms(portalId);
        const now = new Date();
        let created = 0;
        let applied = 0;
        const failed: string[] = [];
        for (const row of rows) {
            try {
                created += await this.applyRow(
                    domain,
                    portalId,
                    row,
                    known,
                    now,
                );
                applied += 1;
            } catch (error) {
                if (error instanceof PlanJournalRowGoneError) {
                    this.logger.warn(
                        `${PLAN_DAYS_LOG_TAG} ${domain}: ${error.message}; остальной журнал применяет он`,
                    );
                    break;
                }
                failed.push(`${row.id}: ${messageOf(error)}`);
            }
        }
        await this.cache.invalidate(domain);
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: журнал сохранений применён — ` +
                `строк ${applied} из ${rows.length}, новых личных норм ${created}`,
        );
        if (failed.length) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: строки журнала сохранений не применены (${failed.join('; ')}) — ` +
                    'остались в журнале и применятся в следующий раз, остальные применены',
                { telegram: true, domain },
            );
        }
        return created;
    }

    /** Одна строка: её нормы и удаление — одной транзакцией. */
    private async applyRow(
        domain: string,
        portalId: bigint,
        row: PlanJournalRow,
        known: PlanNormRecord[],
        now: Date,
    ): Promise<number> {
        const drafts = row.record
            ? journalRowDrafts(
                  {
                      record: row.record,
                      savedDay: portalToday(
                          domain,
                          new Date(row.record.savedAt),
                      ),
                  },
                  known,
              )
            : [];
        const created = await this.journal.apply(
            portalId,
            drafts,
            [row.id],
            now,
        );
        known.push(
            ...drafts.map((draft, index) =>
                journalDraftRecord(draft, `journal-${row.id}-${index}`),
            ),
        );
        return created;
    }
}
