import type { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { ReportResultCacheService } from '../cache/report-result-cache.service';
import type {
    ReportRecountKey,
    ReportRecountMarkService,
} from '../cache/report-recount-mark.service';
import type {
    CallingStatisticJob,
    ReportKpiJob,
} from '../dto/report-kpi.job.dto';

/**
 * «Пересчитать» для одной задачи воркера отчёта — только в режиме
 * хранилища `on` (флаг из задачи; иначе всё как раньше):
 *  - задача пересчёта, взявшись в работу (и при повторе), продлевает свою
 *    отметку «идёт пересчёт», а закончив (или окончательно упав) — снимает
 *    только свою (токен — id задачи);
 *  - обычная задача не пишет ready, не шлёт «готово» и error-конверт, если
 *    идёт пересчёт или нажатие было позже её начала (метка поколения).
 * Не @Injectable: живёт одну задачу.
 */
export class ReportRecountGuard {
    private readonly at: ReportRecountKey;
    private readonly startedAt: number;

    constructor(
        private readonly recounts: ReportRecountMarkService,
        private readonly logger: Pick<Logger, 'log'>,
        private readonly job: Job<ReportKpiJob | CallingStatisticJob>,
        app: string,
    ) {
        this.at = {
            app,
            domain: job.data.domain,
            resultKey: job.data.resultKey,
        };
        this.startedAt = job.processedOn ?? Date.now();
    }

    private get active(): boolean {
        return this.job.data.dayStore === true;
    }

    private get recount(): boolean {
        return this.job.data.forceRefresh === true;
    }

    private get token(): string {
        return String(this.job.id);
    }

    /** Взялась в работу: пересчёт продлевает свою отметку. */
    async start(): Promise<void> {
        if (this.active && this.recount) {
            await this.recounts.renew(this.at, this.token);
        }
    }

    /** Кэш задачи: обычная не пишет ready поверх пересчёта. */
    cache(base: ReportResultCacheService): ReportResultCacheService {
        if (!this.active || this.recount) return base;
        return base.guarded(() =>
            this.recounts.supersedes(this.at, this.startedAt),
        );
    }

    /** Обычная задача, чей результат уже не итоговый. */
    async superseded(): Promise<boolean> {
        if (!this.active || this.recount) return false;
        if (!(await this.recounts.supersedes(this.at, this.startedAt))) {
            return false;
        }
        this.logger.log(
            `[${this.at.domain}] ${this.at.app}: «Пересчитать» новее — результат обычной задачи не отдаём`,
        );
        return true;
    }

    /** Пересчёт закончен (готов или окончательно упал) — снять свою отметку. */
    async finish(): Promise<void> {
        if (this.active && this.recount) {
            await this.recounts.release(this.at, this.token);
        }
    }
}
