import type { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { ReportResultCacheService } from '../cache/report-result-cache.service';
import type {
    ReportRecountKey,
    ReportRecountMarkService,
} from '../cache/report-recount-mark.service';

/** Что guard'у нужно от задачи: портал, ключ результата, «Пересчитать». */
export interface ReportRecountJobData {
    domain: string;
    resultKey: string;
    forceRefresh?: boolean;
    /** Режим хранилища `on` — у отчёта только тогда защита пересчёта. */
    dayStore?: boolean;
}

/**
 * «Пересчитать» для одной задачи воркера отчёта (только в режиме
 * хранилища `on`, флаг из задачи) или дневного дайджеста (всегда —
 * `active`); иначе всё как раньше:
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
    private readonly active: boolean;

    constructor(
        private readonly recounts: ReportRecountMarkService,
        private readonly logger: Pick<Logger, 'log'>,
        private readonly job: Job<ReportRecountJobData>,
        app: string,
        /** Защита включена; не задано — режим хранилища `on` из задачи. */
        active?: boolean,
    ) {
        this.at = {
            app,
            domain: job.data.domain,
            resultKey: job.data.resultKey,
        };
        this.startedAt = job.processedOn ?? Date.now();
        this.active = active ?? job.data.dayStore === true;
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

    /** Защита есть, и это обычная задача (её результат может устареть). */
    get guardsRegular(): boolean {
        return this.active && !this.recount;
    }

    /** Кэш задачи: обычная не пишет ready поверх пересчёта. */
    cache(base: ReportResultCacheService): ReportResultCacheService {
        if (!this.guardsRegular) return base;
        return base.guarded(() => this.supersedes());
    }

    /**
     * Результат обычной задачи уже не итоговый (идёт пересчёт или нажатие
     * позже её начала) — без записи в журнал: для проверок между этапами.
     */
    async supersedes(): Promise<boolean> {
        if (!this.guardsRegular) return false;
        return this.recounts.supersedes(this.at, this.startedAt);
    }

    /** Обычная задача, чей результат уже не итоговый (с записью в журнал). */
    async superseded(): Promise<boolean> {
        if (!(await this.supersedes())) return false;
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
