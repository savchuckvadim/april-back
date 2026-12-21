import { Injectable, Logger } from '@nestjs/common';
import { GoogleSheetsClient } from '@lib/google-sheets';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiDayStorePortalResolver,
    KpiDaySyncRepository,
} from '@lib/kpi-day-store';
import {
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_WRITE_REASON,
    kpiSheetErrorCodeOf,
    kpiSheetErrorText,
    KpiSheetSettingsReader,
    KpiSheetWriter,
    type KpiSheetWriteJob,
    type KpiSheetWriteSummary,
} from '@lib/kpi-sheet';
import { portalToday } from '../../day-store/lib/day-store-clock.util';
import { kpiSheetJobDays, kpiSheetLogLine } from '../lib/kpi-sheet-days.util';
import {
    KpiSheetDayRowsBuilder,
    type KpiSheetBuild,
} from '../rows/kpi-sheet-day-rows.builder';
import { KpiSheetLockService } from './kpi-sheet-lock.service';

const SOURCE = KPI_DAY_SYNC_SOURCE.sheet;

/**
 * Джоба записи портала на лист: настройки (ночь и час — только при
 * включённой записи, кнопка — если таблица задана), свой замок портала,
 * дни (будущие — мимо), строки из хранилища (`KpiSheetDayRowsBuilder`),
 * запись (`KpiSheetWriter`), состояние каждого дня в kpi_day_sync
 * (`sheet`: строк, когда, ошибка, итог записи) и строка журнала: дни,
 * строк обновлено/дописано, мс, запросов к Google, через прокси ли.
 * Сбой Google — ошибка дней по-русски, джоба не падает (следующая ночь
 * повторит).
 */
@Injectable()
export class KpiSheetWriteService {
    private readonly logger = new Logger(KpiSheetWriteService.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly builder: KpiSheetDayRowsBuilder,
        private readonly writer: KpiSheetWriter,
        private readonly client: GoogleSheetsClient,
        private readonly syncs: KpiDaySyncRepository,
        private readonly locks: KpiSheetLockService,
    ) {}

    async run(job: KpiSheetWriteJob, now: Date = new Date()): Promise<void> {
        const { domain } = job;
        const settings = await this.settings.forDomain(domain);
        const manual = job.reason === KPI_SHEET_WRITE_REASON.manual;
        if (!settings.spreadsheetId || (!manual && !settings.enabled)) {
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} ${domain}: запись выключена или таблица не задана — пропуск`,
            );
            return;
        }
        const lock = await this.locks.acquire(domain);
        if (!lock) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: лист пишет другая джоба дольше ожидания — пропуск (${job.reason})`,
            );
            return;
        }
        try {
            const today = portalToday(domain, now);
            const days = kpiSheetJobDays(job, settings, today);
            if (!days.length) return;
            const portalId = await this.portals.requirePortalId(domain);
            const build = await this.builder.build(domain, days, today);
            const written = await this.write(
                domain,
                settings.spreadsheetId,
                settings.tabName,
                build,
            );
            await this.record(portalId, build, written, now);
            const skipped = [...build.days.values()].filter(
                day => !day.ok,
            ).length;
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} ${kpiSheetLogLine(domain, days, skipped, written.summary)}`,
            );
        } finally {
            await this.locks.release(lock);
        }
    }

    /** Запись строк на лист; сбой — текст причины для дней. */
    private async write(
        domain: string,
        spreadsheetId: string,
        tabName: string,
        build: KpiSheetBuild,
    ): Promise<{ summary: KpiSheetWriteSummary | null; error: string | null }> {
        if (!build.table.rows.length) return { summary: null, error: null };
        try {
            const summary = await this.writer.write(
                this.client.open(spreadsheetId),
                tabName,
                build.table,
            );
            return { summary, error: null };
        } catch (error) {
            const code = kpiSheetErrorCodeOf(error);
            const account = await this.client.serviceAccount();
            this.logger.error(
                `${KPI_SHEET_LOG_TAG} ${domain}: запись в таблицу не прошла (${code}) — ${(error as Error).message}`,
                { telegram: true, domain },
            );
            return {
                summary: null,
                error: kpiSheetErrorText(code, account.clientEmail),
            };
        }
    }

    /** Состояние дней: записан (строк, итог) или почему нет. */
    private async record(
        portalId: bigint,
        build: KpiSheetBuild,
        written: { summary: KpiSheetWriteSummary | null; error: string | null },
        now: Date,
    ): Promise<void> {
        for (const [day, outcome] of build.days) {
            const error = outcome.ok
                ? written.error
                : kpiSheetErrorText(outcome.error, null);
            await this.syncs.upsertDay(portalId, day, SOURCE, {
                status: error
                    ? KPI_DAY_SYNC_STATUS.error
                    : KPI_DAY_SYNC_STATUS.ok,
                rowsCount: outcome.ok && !error ? outcome.rows : 0,
                syncedAt: now,
                error,
            });
            const counts = written.summary?.byDay.get(day);
            if (outcome.ok && written.summary && counts) {
                await this.syncs.setSheetWriteMark(portalId, day, {
                    at: now.toISOString(),
                    updated: counts.updated,
                    appended: counts.appended,
                    ms: written.summary.ms,
                    requests: written.summary.requests,
                    viaProxy: written.summary.viaProxy,
                });
            }
        }
    }
}
