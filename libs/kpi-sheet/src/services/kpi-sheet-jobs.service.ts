import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { assertDayRange, KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import { QueueDispatcherService } from '@lib/queue';
import {
    KPI_SHEET_ENQUEUE_MARKER_PREFIX,
    KPI_SHEET_ENQUEUE_MARKER_TTL_SECONDS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_WRITE_MAX_DAYS,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_JOB_OPTIONS,
    KPI_SHEET_QUEUE,
    KPI_SHEET_WRITE_REASON,
    kpiSheetWriteJobId,
    type KpiSheetWriteJob,
} from '../constants/kpi-sheet-jobs.const';
import {
    KPI_SHEET_ERROR,
    kpiSheetErrorText,
} from '../constants/kpi-sheet-messages.const';
import { settingsNotes } from '../lib/kpi-sheet-views.util';
import {
    KPI_SHEET_WRITE_STATUS,
    type KpiSheetWriteResult,
} from '../types/kpi-sheet-admin.type';
import { KpiSheetSettingsReader } from './kpi-sheet-settings.reader';

/** Состояния джоб Bull, при которых запись портала считается идущей. */
const BUSY_JOB_STATES = ['waiting', 'active', 'delayed'] as const;

/** Что ставить: портал и дни (оба края или ни одного). */
export interface KpiSheetWriteInput {
    domain: string;
    from?: string;
    to?: string;
}

interface BusyJobData {
    kind?: unknown;
    domain?: unknown;
}

/**
 * «Записать сейчас» из админки: джоба записи уходит в очередь
 * `kpi-google-sheet`, пишет воркер kpi-report-sales; ответ — сразу.
 * Без дней — окно ночной записи (воркер считает его по местному «сегодня»).
 * Пишет и при выключенной ночной записи (согласовать лист на тестовом
 * файле), если таблица задана. Второй клик новую не ставит: маркер в
 * Redis (SET NX на 60 с) и проверка ждущих и идущих джоб портала. jobId —
 * с меткой запуска (Bull не повторяет jobId из хранимых завершённых).
 */
@Injectable()
export class KpiSheetJobsService {
    private readonly logger = new Logger(KpiSheetJobsService.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly dispatcher: QueueDispatcherService,
        private readonly redis: RedisService,
    ) {}

    async write(
        input: KpiSheetWriteInput,
        now: Date = new Date(),
    ): Promise<KpiSheetWriteResult> {
        const { domain } = input;
        await this.portals.requirePortalId(domain);
        const range = this.rangeOf(input);
        const settings = await this.settings.forDomain(domain);
        const notes = settingsNotes(
            settings,
            await this.settings.dependencies(domain),
        );
        const result = { domain, from: range.from, to: range.to, notes };
        if (!settings.spreadsheetId) {
            return {
                ...result,
                status: KPI_SHEET_WRITE_STATUS.notConfigured,
                jobId: null,
                message: kpiSheetErrorText(KPI_SHEET_ERROR.notConfigured, null),
            };
        }
        if (
            !(await this.takeMarker(domain)) ||
            (await this.hasBusyJob(domain))
        ) {
            return {
                ...result,
                status: KPI_SHEET_WRITE_STATUS.alreadyRunning,
                jobId: null,
                message:
                    'У портала уже идёт или ждёт запись в таблицу — новая не ' +
                    'поставлена. Дождитесь окончания и посмотрите состояние дней.',
            };
        }
        const job: KpiSheetWriteJob = {
            kind: KPI_SHEET_JOB_KIND.write,
            domain,
            reason: KPI_SHEET_WRITE_REASON.manual,
            ...(range.from && range.to
                ? { from: range.from, to: range.to }
                : {}),
            stamp: String(now.getTime()),
        };
        const jobId = kpiSheetWriteJobId(job);
        await this.dispatcher.dispatch<KpiSheetWriteJob>(
            KPI_SHEET_QUEUE,
            KPI_SHEET_JOB_NAME,
            job,
            jobId,
            KPI_SHEET_JOB_OPTIONS,
        );
        this.logger.log(
            `${KPI_SHEET_LOG_TAG} ${domain}: запись поставлена → ${jobId}`,
        );
        return {
            ...result,
            status: KPI_SHEET_WRITE_STATUS.queued,
            jobId,
            message: range.from
                ? `Запись дней ${range.from} — ${range.to} поставлена в очередь.`
                : 'Запись последних дней (окно ночной записи) поставлена в очередь.',
        };
    }

    /** Оба края или ни одного; диапазон — в пределе. */
    private rangeOf(input: KpiSheetWriteInput): {
        from: string | null;
        to: string | null;
    } {
        if (!input.from && !input.to) return { from: null, to: null };
        if (!input.from || !input.to) {
            throw new BadRequestException(
                'Задайте оба края периода (from и to) или ни одного.',
            );
        }
        assertDayRange(input.from, input.to, {
            days: KPI_SHEET_WRITE_MAX_DAYS,
        });
        return { from: input.from, to: input.to };
    }

    private async takeMarker(domain: string): Promise<boolean> {
        const result = await this.redis
            .getClient()
            .set(
                `${KPI_SHEET_ENQUEUE_MARKER_PREFIX}:${domain}`,
                '1',
                'EX',
                KPI_SHEET_ENQUEUE_MARKER_TTL_SECONDS,
                'NX',
            );
        return result !== null;
    }

    private async hasBusyJob(domain: string): Promise<boolean> {
        const queue = this.dispatcher.getQueue(KPI_SHEET_QUEUE);
        const jobs = await queue.getJobs([...BUSY_JOB_STATES]);
        return jobs.some(job => {
            const data = (job?.data ?? {}) as BusyJobData;
            return (
                data.kind === KPI_SHEET_JOB_KIND.write && data.domain === domain
            );
        });
    }
}
