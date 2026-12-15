import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { AppCacheService } from '@lib/app-cache';
import type { BitrixBaseApi } from '@lib/bitrix';
import { AirtimeCacheService } from '../../../airtime/cache/airtime-cache.service';
import { AirtimeStatisticUseCase } from '../../../airtime/use-cases/kpi-airtime.use-case';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiCallFactRepository,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    type IsoDayRange,
} from '@lib/kpi-day-store';
import type { BXUserDto } from '../../../shared/dto/bx-user.dto';
import { CallingStatisticUseCase } from '../../../report/use-cases/kpi-calling-statistic.use-case';
import {
    DAY_STORE_CALLS_READY_GRACE_MS,
    DAY_STORE_CHECK_LOG_TAG,
} from '../../constants/day-store.const';
import { unreadyDays } from '../../lib/day-store-readiness.util';
import {
    compareAirtime,
    compareCallingCounts,
    formatCallsCheckLine,
    type DayStoreCallsComparison,
} from '../lib/call-check.util';

/**
 * Сверка телефонии хранилища со старой статистикой звонков (ночная
 * самопроверка): за период, все дни которого «готовы» (полная загрузка
 * телефонии после конца дня), — старый счёт тем же
 * `CallingStatisticUseCase` (батч result_total в Битрикс, без кэша и без
 * хранилища) и суммы часов kpi_call_facts; итог — строкой в журнал. За
 * один день — ещё и эфирное время (старая ручка `AirtimeStatisticUseCase`
 * с её кэшем ячеек против колонок эфира хранилища). Звонок ровно в
 * 00:00:00 первого дня старые ручки не считают (строгий `>`), хранилище —
 * считает: допустимая разница.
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
        private readonly appCache: AppCacheService,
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
        const unready = unreadyDays(
            domain,
            states,
            period.from,
            period.to,
            DAY_STORE_CALLS_READY_GRACE_MS,
        );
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
        this.write(formatCallsCheckLine(head, comparison), comparison);
        if (period.from === period.to) {
            const airtime = compareAirtime(
                await this.legacyAirtime(bitrix.api, domain, period, users),
                stored,
            );
            this.write(formatCallsCheckLine(head, airtime, 'эфир'), airtime);
        }
        return comparison;
    }

    /** Эфир старой ручкой (с её кэшем ячеек) за период. */
    private async legacyAirtime(
        api: BitrixBaseApi,
        domain: string,
        period: IsoDayRange,
        users: readonly BXUserDto[],
    ) {
        const useCase = new AirtimeStatisticUseCase(
            api,
            new AirtimeCacheService(this.appCache),
            domain,
        );
        const result = await useCase.get({
            domain,
            filters: {
                departament: [...users],
                dateFrom: period.from,
                dateTo: period.to,
            },
        });
        return result.users;
    }

    private write(line: string, comparison: DayStoreCallsComparison): void {
        if (comparison.mismatched) this.logger.warn(line);
        else this.logger.log(line);
    }
}
