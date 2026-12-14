import { Injectable, Logger } from '@nestjs/common';
import {
    enumerateIsoDays,
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_CATCH_UP_DAYS_BACK,
    DAY_STORE_CATCH_UP_MAX_DAYS,
    DAY_STORE_LOG_TAG,
    DAY_STORE_NIGHTLY_DAYS_BACK,
} from '../constants/day-store.const';
import { nightlyRange } from '../lib/day-store-clock.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DayStoreSelfCheckService } from './day-store-self-check.service';
import { DayStoreSyncService } from './day-store-sync.service';
import { DayStoreTopUpService } from './day-store-top-up.service';

/** Итог ночной задачи для журнала и тестов. */
export interface DayStoreNightlyResult {
    topUp: DayStoreDayResult | null;
    reread: DayStoreDayResult[];
    catchUp: DayStoreDayResult[];
    /** Сбои шагов и дней строками — в итог и тревогу. */
    failures: string[];
}

/** Исходы загрузки, которые считаются сбоем. */
const FAILED: ReadonlySet<string> = new Set([
    DAY_STORE_SYNC_OUTCOME.error,
    DAY_STORE_SYNC_OUTCOME.locked,
]);

const failuresOf = (results: readonly DayStoreDayResult[]): string[] =>
    results
        .filter(result => FAILED.has(result.outcome))
        .map(
            result =>
                `${result.day}: ${result.outcome}${result.message ? ` — ${result.message}` : ''}`,
        );

/**
 * Дни догона: не готовые к сверке (то же правило, что у сверки), свежие
 * первыми, без только что перечитанных, не больше 10 за ночь.
 */
export function catchUpDays(
    unready: readonly string[],
    skip: ReadonlySet<string>,
): string[] {
    return [...unready]
        .reverse()
        .filter(day => !skip.has(day))
        .slice(0, DAY_STORE_CATCH_UP_MAX_DAYS);
}

/**
 * Ночная задача портала (по местному часу): дочитка от курсора, полная
 * перечитка трёх прошлых дней (ловит удаления, закрывает дни старше
 * вчерашнего), догон не готовых дней за 60 дней (не больше 10 за ночь),
 * самопроверка. Каждый шаг — в своём try/catch; итоговая строка пишется
 * всегда, при сбоях — с тревогой.
 */
@Injectable()
export class DayStoreNightlyService {
    private readonly logger = new Logger(DayStoreNightlyService.name);

    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly topUps: DayStoreTopUpService,
        private readonly sync: DayStoreSyncService,
        private readonly selfCheck: DayStoreSelfCheckService,
    ) {}

    async run(domain: string, today: string): Promise<DayStoreNightlyResult> {
        const result: DayStoreNightlyResult = {
            topUp: null,
            reread: [],
            catchUp: [],
            failures: [],
        };
        const step = async (
            name: string,
            work: () => Promise<void>,
        ): Promise<void> => {
            try {
                await work();
            } catch (error) {
                result.failures.push(`${name}: ${(error as Error).message}`);
            }
        };
        await step('дочитка', async () => {
            const topUp = await this.topUps.topUp(domain);
            result.topUp = topUp;
            result.failures.push(
                ...failuresOf([topUp]).map(line => `дочитка ${line}`),
            );
        });
        const range = nightlyRange(today, DAY_STORE_NIGHTLY_DAYS_BACK);
        const rereadDays = enumerateIsoDays(range.from, range.to);
        await step('перечитка', async () => {
            result.reread = await this.sync.syncDays(domain, rereadDays);
            result.failures.push(...failuresOf(result.reread));
        });
        await step('догон', async () => {
            result.catchUp = await this.catchUp(
                domain,
                today,
                new Set(rereadDays),
            );
            result.failures.push(...failuresOf(result.catchUp));
        });
        await step('самопроверка', () => this.selfCheck.run(domain, today));
        this.report(domain, today, result);
        return result;
    }

    /** Итоговая строка ночи: всегда; при сбоях — ошибкой с тревогой. */
    private report(
        domain: string,
        today: string,
        result: DayStoreNightlyResult,
    ): void {
        const line =
            `${DAY_STORE_LOG_TAG} ${domain} ночь ${today}: дочитка ` +
            `${result.topUp?.outcome ?? 'не выполнена'}, перечитано ` +
            `${result.reread.length}, догнано ${result.catchUp.length}, ` +
            `сбоев ${result.failures.length}`;
        if (result.failures.length) {
            this.logger.error(`${line}: ${result.failures.join('; ')}`, {
                telegram: true,
                domain,
            });
        } else {
            this.logger.log(line);
        }
    }

    /** Догон не готовых к сверке дней за последние 60 дней. */
    private async catchUp(
        domain: string,
        today: string,
        skip: ReadonlySet<string>,
    ): Promise<DayStoreDayResult[]> {
        const portalId = await this.portals.requirePortalId(domain);
        const from = shiftIsoDay(today, -DAY_STORE_CATCH_UP_DAYS_BACK);
        const to = shiftIsoDay(today, -1);
        const states = await this.syncs.listRange(
            portalId,
            from,
            to,
            KPI_DAY_SYNC_SOURCE.events,
        );
        const days = catchUpDays(unreadyDays(domain, states, from, to), skip);
        return days.length ? this.sync.syncDays(domain, days) : [];
    }
}
