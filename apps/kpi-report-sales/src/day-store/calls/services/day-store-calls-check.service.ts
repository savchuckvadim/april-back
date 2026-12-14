import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiCallFactRepository,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    type IsoDayRange,
} from '@lib/kpi-day-store';
import type { BXUserDto } from '../../../shared/dto/bx-user.dto';
import { CallingStatisticUseCase } from '../../../report/use-cases/kpi-calling-statistic.use-case';
import { DAY_STORE_CHECK_LOG_TAG } from '../../constants/day-store.const';
import { unreadyDays } from '../../lib/day-store-readiness.util';
import {
    compareCallingCounts,
    formatCallsCheckLine,
    type DayStoreCallsComparison,
} from '../lib/call-check.util';

/**
 * Сверка телефонии хранилища со старой статистикой звонков (ночная
 * самопроверка): за период, все дни которого «готовы» (полная загрузка
 * телефонии после конца дня), — старый счёт тем же
 * `CallingStatisticUseCase` (батч result_total в Битрикс, без кэша и без
 * хранилища) и суммы часов kpi_call_facts; итог — строкой в журнал.
 * Ошибка бросается — самопроверка считает упавшие периоды. Битрикс —
 * через PBXService.init внутри вызова.
 */
@Injectable()
export class DayStoreCallsCheckService {
    private readonly logger = new Logger(DayStoreCallsCheckService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly calls: KpiCallFactRepository,
    ) {}

    /** Сверить период; не готов — null (пропуск в журнал). */
    async checkOrThrow(
        domain: string,
        period: IsoDayRange,
        users: readonly BXUserDto[],
    ): Promise<DayStoreCallsComparison | null> {
        const head = `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${period.from}…${period.to}`;
        const portalId = await this.portals.requirePortalId(domain);
        const states = await this.syncs.listRange(
            portalId,
            period.from,
            period.to,
            KPI_DAY_SYNC_SOURCE.calls,
        );
        const unready = unreadyDays(domain, states, period.from, period.to);
        if (unready.length) {
            this.logger.log(
                `${head} звонки: не готово дней ${unready.length} — сверка пропущена`,
            );
            return null;
        }
        const { bitrix } = await this.pbx.init(domain);
        const legacy = await new CallingStatisticUseCase(bitrix.api).get({
            domain,
            filters: {
                departament: [...users],
                dateFrom: period.from,
                dateTo: period.to,
            },
        });
        const stored = await this.calls.sumByUsers({
            portalId,
            from: period.from,
            to: period.to,
            userIds: users.map(user => Number(user.ID)),
        });
        const comparison = compareCallingCounts(legacy, stored);
        const line = formatCallsCheckLine(head, comparison);
        if (comparison.mismatched) this.logger.warn(line);
        else this.logger.log(line);
        return comparison;
    }
}
