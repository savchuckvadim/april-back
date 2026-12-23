import { Injectable, Logger } from '@nestjs/common';
import {
    KPI_TASK_STORE_LOG_TAG,
    KpiTaskFactRepository,
} from '@lib/kpi-task-store';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    portalHourStart,
    portalToday,
} from '../../day-store/lib/day-store-clock.util';
import { DigestPartitionCacheService } from '../../digest/cache/digest-partition-cache.service';
import { digestTaskCandidateOfFact } from '../../digest/lib/digest-task-candidate.mapper';
import { needsDigestTaskHistory } from '../../digest/lib/digest-task-classify.util';
import { DigestTaskHistoryReader } from '../../digest/use-cases/digest-task-history.reader';
import { KPI_TASK_STORE_WARM_UP_HISTORY_CAP } from '../constants/task-store.const';
import type { KpiTaskStoreAfterPass } from './task-store-pass.service';

/** Итог прогрева (для журнала и тестов); задачи дайджеста выключены — null. */
export interface KpiTaskHistoryWarmUp {
    targets: number;
    cached: number;
    calls: number;
    missing: number;
}

/**
 * Прогрев истории задач для дайджеста (шаг 10 плана) после удачной
 * дочитки по расписанию: у порталов с задачами в дайджесте
 * (`digest_tasks_enabled`) задачи группы, изменённые с начала местного
 * дня, со сроком не раньше начала дня, кроме «созданных сегодня без
 * правок» (то же правило `needsDigestTaskHistory`), — история в тот же
 * кэш, что у дайджеста (ключ id + момент изменения; прочитанное раньше
 * берётся из кэша, Битрикс не трогается). Инстанс Битрикса — тот же, что у
 * дочитки (параметром), полоса — та же. @Injectable без bitrix-состояния.
 */
@Injectable()
export class KpiTaskHistoryWarmUpService {
    private readonly logger = new Logger(KpiTaskHistoryWarmUpService.name);

    constructor(
        private readonly appSettings: PortalAppSettingsService,
        private readonly facts: KpiTaskFactRepository,
        private readonly cache: DigestPartitionCacheService,
    ) {}

    async warm(
        after: KpiTaskStoreAfterPass,
    ): Promise<KpiTaskHistoryWarmUp | null> {
        const { domain, portalId, groupId, bitrix, now } = after;
        if (!(await this.digestTasksEnabled(domain))) return null;
        const startedAt = Date.now();
        const d0 = portalHourStart(domain, portalToday(domain, now), 0);
        const rows = await this.facts.findInRanges({
            portalId,
            groupId,
            ranges: [{ changedFrom: d0, deadlineFrom: d0 }],
        });
        const targets = rows
            .map(digestTaskCandidateOfFact)
            .filter(task => needsDigestTaskHistory(task, d0.getTime()))
            .map(task => ({ taskId: task.id, changedAt: task.changedAt }));
        if (!targets.length) {
            return { targets: 0, cached: 0, calls: 0, missing: 0 };
        }
        const result = await new DigestTaskHistoryReader(
            bitrix,
            this.cache,
            domain,
            this.logger,
            KPI_TASK_STORE_WARM_UP_HISTORY_CAP,
        ).read(targets);
        const warmUp: KpiTaskHistoryWarmUp = {
            targets: targets.length,
            cached: result.cached,
            calls: result.calls,
            missing: result.missing.size,
        };
        this.logger.log(
            `${KPI_TASK_STORE_LOG_TAG} ${domain} прогрев истории задач: задач ${warmUp.targets}, ` +
                `из кэша ${warmUp.cached}, вызовов ${warmUp.calls}, не успели ${warmUp.missing}, ` +
                `за ${Date.now() - startedAt} мс`,
        );
        return warmUp;
    }

    private async digestTasksEnabled(domain: string): Promise<boolean> {
        const values = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.kpiSales,
        );
        return values.digestTasksEnabled === true;
    }
}
