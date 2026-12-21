import { Injectable, Logger } from '@nestjs/common';
import { GoogleSheetsClient } from '@lib/google-sheets';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_WRITE_REASON,
    kpiSheetErrorCodeOf,
    kpiSheetErrorMessage,
    kpiSheetErrorText,
    KpiSheetSettingsReader,
    KpiSheetWriter,
    type KpiSheetWriteJob,
    type KpiSheetWriteSummary,
} from '@lib/kpi-sheet';
import { portalToday } from '../../day-store/lib/day-store-clock.util';
import {
    kpiSheetPortalLockKey,
    kpiSheetTargetLockKey,
} from '../constants/kpi-sheet-app.const';
import { KpiSheetDeferredError } from '../lib/kpi-sheet-deferred.error';
import { kpiSheetJobDays, kpiSheetLogLine } from '../lib/kpi-sheet-days.util';
import {
    KpiSheetDayRowsBuilder,
    type KpiSheetBuild,
} from '../rows/kpi-sheet-day-rows.builder';
import { KpiSheetDayStateRecorder } from './kpi-sheet-day-state.recorder';
import { KpiSheetDeferral } from './kpi-sheet-deferral.service';
import {
    KpiSheetLockService,
    type KpiSheetLock,
} from './kpi-sheet-lock.service';

/** Итог записи на лист: сводка или текст причины для дней. */
interface KpiSheetWritten {
    summary: KpiSheetWriteSummary | null;
    error: string | null;
}

/** Куда пишется: таблица и лист (в метку дня). */
interface KpiSheetTarget {
    spreadsheetId: string;
    tabName: string;
}

/**
 * Джоба записи портала на лист: настройки (ночь и час — только при
 * включённой записи, кнопка — если таблица задана), замки портала и цели
 * (таблица + лист), дни (будущие — мимо), строки из хранилища, запись,
 * состояние каждого дня и строка журнала: дни, строк обновлено/дописано,
 * мс, запросов к Google, через прокси ли. Портал занят (замок, перечитка
 * хранилища) — джоба откладывается (`KpiSheetDeferral`), а не теряется;
 * дочитка не удалась — записывается то, чему верим, а джоба повторяется
 * (кроме ежечасной сегодняшней строки: её повторит следующий час).
 * Сбой Google — ошибка дней по-русски, джоба не падает.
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
        private readonly states: KpiSheetDayStateRecorder,
        private readonly locks: KpiSheetLockService,
        private readonly deferral: KpiSheetDeferral,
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
        const days = kpiSheetJobDays(job, settings, portalToday(domain, now));
        if (!days.length) return;
        const target = {
            spreadsheetId: settings.spreadsheetId,
            tabName: settings.tabName,
        };
        const locks = await this.takeLocks(domain, target);
        if (!locks) {
            await this.deferral.defer(
                job,
                days,
                'лист или портал пишет другая задача',
                now,
            );
            return;
        }
        try {
            await this.writeDays(job, target, days, now);
        } catch (error) {
            if (!(error instanceof KpiSheetDeferredError)) throw error;
            await this.deferral.defer(job, days, error.reason, now);
        } finally {
            for (const lock of locks) await this.locks.release(lock);
        }
    }

    private async writeDays(
        job: KpiSheetWriteJob,
        target: KpiSheetTarget,
        days: readonly string[],
        now: Date,
    ): Promise<void> {
        const { domain } = job;
        const portalId = await this.portals.requirePortalId(domain);
        const build = await this.builder.build(
            domain,
            days,
            portalToday(domain, now),
            now,
            { retryFailedTopUp: job.reason !== KPI_SHEET_WRITE_REASON.today },
        );
        const written = await this.write(domain, target, build);
        await this.record(portalId, build, written, target, now);
        const skipped = [...build.days.values()].filter(day => !day.ok).length;
        this.logger.log(
            `${KPI_SHEET_LOG_TAG} ${kpiSheetLogLine(domain, days, skipped, written.summary)}`,
        );
        if (build.retry) {
            await this.deferral.defer(
                job,
                build.retry.days,
                build.retry.reason,
                now,
                KPI_SHEET_ERROR.topUpFailed,
            );
        }
    }

    /** Замки портала и цели записи; любой занят — null (свои сняты). */
    private async takeLocks(
        domain: string,
        target: KpiSheetTarget,
    ): Promise<KpiSheetLock[] | null> {
        const taken: KpiSheetLock[] = [];
        for (const key of [
            kpiSheetPortalLockKey(domain),
            kpiSheetTargetLockKey(target.spreadsheetId, target.tabName),
        ]) {
            const lock = await this.locks.acquire(key);
            if (!lock) {
                for (const own of taken) await this.locks.release(own);
                return null;
            }
            taken.push(lock);
        }
        return taken;
    }

    /** Запись строк на лист; сбой — текст причины для дней. */
    private async write(
        domain: string,
        target: KpiSheetTarget,
        build: KpiSheetBuild,
    ): Promise<KpiSheetWritten> {
        if (!build.table.rows.length) return { summary: null, error: null };
        try {
            const summary = await this.writer.write(
                this.client.open(target.spreadsheetId),
                target.tabName,
                build.table,
                domain,
            );
            return { summary, error: null };
        } catch (error) {
            const account = await this.client.serviceAccount();
            this.logger.error(
                `${KPI_SHEET_LOG_TAG} ${domain}: запись в таблицу не прошла (${kpiSheetErrorCodeOf(error)}) — ${(error as Error).message}`,
                { telegram: true, domain },
            );
            return {
                summary: null,
                error: kpiSheetErrorMessage(error, account.clientEmail),
            };
        }
    }

    /** Состояние дней: записан (строк, итог, куда) или почему нет. */
    private async record(
        portalId: bigint,
        build: KpiSheetBuild,
        written: KpiSheetWritten,
        target: KpiSheetTarget,
        now: Date,
    ): Promise<void> {
        for (const [day, outcome] of build.days) {
            if (!outcome.ok || written.error) {
                const error = outcome.ok
                    ? (written.error ?? '')
                    : kpiSheetErrorText(outcome.error, null);
                await this.states.failed(portalId, day, error, now);
                continue;
            }
            const counts = written.summary?.byDay.get(day);
            await this.states.written(
                portalId,
                day,
                outcome.rows,
                {
                    at: now.toISOString(),
                    updated: counts?.updated ?? 0,
                    appended: counts?.appended ?? 0,
                    ms: written.summary?.ms ?? 0,
                    requests: written.summary?.requests ?? 0,
                    viaProxy: written.summary?.viaProxy ?? false,
                    ...target,
                },
                now,
            );
        }
    }
}
