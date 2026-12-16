import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PlanTargetsService } from '../domain/plan-targets.service';
import { PlanUserFieldsService } from '../domain/plan-user-fields.service';
import type { PlanTargetSaveItemDto } from '../dto/plan-targets.dto';
import { PLAN_DAYS_LOG_TAG } from '../by-day/constants/plan-days.const';
import { PLAN_MIRROR_JOB_KIND } from '../by-day/constants/plan-mirror.const';
import { PlanDaysRepository } from '../by-day/services/plan-days.repository';
import { PlanFieldsSyncService } from '../by-day/services/plan-fields-sync.service';
import { PlanJournalService } from '../by-day/services/plan-journal.service';
import { PlanMirrorQueue } from '../by-day/services/plan-mirror.queue';
import { PlanPeriodService } from '../by-day/services/plan-period.service';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Сохранение планов старым окном (`targets/save`) — поведение по настройке
 * портала `report_plans_by_day`:
 *  - выключено — ровно как на проде: поля пользователя пишутся батчем.
 *    ПОСЛЕ записи полей (запрос без исключения), если у портала УЖЕ есть
 *    нормы (планы по дням когда-то включали), сохранение пишется в журнал:
 *    при включении оно станет личными нормами. Норм нет — журнал не
 *    пишется (следующее включение перенесёт поля первым переносом;
 *    отметка прошлого переноса и ждущие строки журнала, если были,
 *    снимаются). Сбой этого учёта (база) сохранение не роняет: warn и
 *    тревога, ответ — как на проде;
 *  - включено — поля напрямую не пишутся: журнал → его применение под
 *    замком зеркала (вместе с первым переносом, если его не было) →
 *    зеркало в очередь (поля запишет оно).
 * Без bitrix-состояния: инстанс Битрикса — на вызов.
 */
@Injectable()
export class PlanTargetsSaveService {
    private readonly logger = new Logger(PlanTargetsSaveService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly sync: PlanFieldsSyncService,
        private readonly journal: PlanJournalService,
        private readonly mirrors: PlanMirrorQueue,
    ) {}

    /**
     * Возвращает число сотрудников в сохранении (как на проде). `savedBy`
     * — автор для журнала (requesterUserId, сверенный с сессией) или null.
     */
    async save(
        domain: string,
        targets: readonly PlanTargetSaveItemDto[],
        savedBy: number | null,
    ): Promise<number> {
        if (await this.periods.enabled(domain)) {
            return this.saveByDay(domain, targets, savedBy);
        }
        return this.saveFields(domain, targets, savedBy);
    }

    private async saveFields(
        domain: string,
        targets: readonly PlanTargetSaveItemDto[],
        savedBy: number | null,
    ): Promise<number> {
        const { bitrix } = await this.pbx.init(domain);
        await new PlanUserFieldsService(
            domain,
            this.pbx,
            bitrix,
        ).ensureInstalled();
        const updated = await new PlanTargetsService(bitrix).saveTargets([
            ...targets,
        ]);
        if (targets.length) {
            await this.journalIfNorms(domain, targets, savedBy);
        }
        return updated;
    }

    /**
     * Выключено, поля уже записаны: журнал — только если нормы уже есть.
     * Любой сбой — warn и тревога, без исключения (путь прода).
     */
    private async journalIfNorms(
        domain: string,
        targets: readonly PlanTargetSaveItemDto[],
        savedBy: number | null,
    ): Promise<void> {
        try {
            const portalId = await this.repository.requirePortalId(domain);
            if ((await this.repository.countNorms(portalId)) === 0) {
                await this.sync.resetImportMark(domain, portalId);
                return;
            }
            await this.journal.record(domain, portalId, targets, savedBy);
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: планы сохранены в поля, но журнал планов по дням не записан — ` +
                    `${messageOf(error)}; при включении планов по дням это сохранение не станет нормой`,
                { telegram: true, domain },
            );
        }
    }

    private async saveByDay(
        domain: string,
        targets: readonly PlanTargetSaveItemDto[],
        savedBy: number | null,
    ): Promise<number> {
        if (!targets.length) return 0;
        const portalId = await this.repository.requirePortalId(domain);
        await this.journal.record(domain, portalId, targets, savedBy);
        await this.periods.portalReady(domain);
        await this.mirrors.enqueue(domain, PLAN_MIRROR_JOB_KIND.targets);
        return new Set(targets.map(item => item.userId)).size;
    }
}
