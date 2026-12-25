import { Injectable, Logger } from '@nestjs/common';
import {
    enumerateIsoDays,
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    shiftIsoDay,
    type KpiDaySyncSource,
} from '@lib/kpi-day-store';
import { DayStoreCallsSyncService } from '../calls/services/day-store-calls-sync.service';
import { DayStoreCallsTopUpService } from '../calls/services/day-store-calls-top-up.service';
import {
    DAY_STORE_CALLS_READY_GRACE_MS,
    DAY_STORE_CATCH_UP_DAYS_BACK,
    DAY_STORE_CATCH_UP_MAX_DAYS,
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOG_TAG,
    DAY_STORE_NIGHTLY_DAYS_BACK,
} from '../constants/day-store.const';
import { nightlyRange } from '../lib/day-store-clock.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DAY_STORE_TOP_UP_TRIGGER, timedTopUp } from '../metrics';
import { DayStoreSelfCheckService } from './day-store-self-check.service';
import { DayStoreSyncService } from './day-store-sync.service';
import { DayStoreTopUpService } from './day-store-top-up.service';

/** Итог ночной задачи для журнала и тестов. */
export interface DayStoreNightlyResult {
    topUp: DayStoreDayResult | null;
    reread: DayStoreDayResult[];
    catchUp: DayStoreDayResult[];
    /** Телефония: дочитка, перечитка трёх дней, догон. */
    callsTopUp: DayStoreDayResult | null;
    callsReread: DayStoreDayResult[];
    callsCatchUp: DayStoreDayResult[];
    /** Сбои шагов и дней строками — в итог и тревогу. */
    failures: string[];
}

/**
 * Фоновая загрузка: лимит Битрикса — ждать сброса окна; в значении замка —
 * «ночная задача».
 */
const BACKGROUND = {
    waitForLimit: true,
    lockKind: DAY_STORE_LOCK_KIND.nightly,
} as const;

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
 * вчерашнего), догон не готовых дней за 60 дней (не больше 10 за ночь) —
 * для записей, затем то же для телефонии, — самопроверка. Каждый шаг — в своём try/catch; итоговая строка пишется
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
        private readonly callsTopUps: DayStoreCallsTopUpService,
        private readonly callsSync: DayStoreCallsSyncService,
        private readonly selfCheck: DayStoreSelfCheckService,
    ) {}

    async run(domain: string, today: string): Promise<DayStoreNightlyResult> {
        const result: DayStoreNightlyResult = {
            topUp: null,
            reread: [],
            catchUp: [],
            callsTopUp: null,
            callsReread: [],
            callsCatchUp: [],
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
            const topUp = await timedTopUp(
                domain,
                DAY_STORE_TOP_UP_TRIGGER.nightly,
                () => this.topUps.topUp(domain),
            );
            result.topUp = topUp;
            result.failures.push(
                ...failuresOf([topUp]).map(line => `дочитка ${line}`),
            );
        });
        const range = nightlyRange(today, DAY_STORE_NIGHTLY_DAYS_BACK);
        const rereadDays = enumerateIsoDays(range.from, range.to);
        await step('перечитка', async () => {
            result.reread = await this.sync.syncDays(
                domain,
                rereadDays,
                BACKGROUND,
            );
            result.failures.push(...failuresOf(result.reread));
        });
        await step('догон', async () => {
            result.catchUp = await this.catchUp(
                domain,
                today,
                new Set(rereadDays),
                KPI_DAY_SYNC_SOURCE.events,
            );
            result.failures.push(...failuresOf(result.catchUp));
        });
        await this.runCalls(domain, today, rereadDays, result, step);
        await step('самопроверка', () => this.selfCheck.run(domain, today));
        this.report(domain, today, result);
        return result;
    }

    /**
     * Телефония: дочитка → перечитка трёх дней → догон. Нет прав или тарифа
     * на телефонию — одна строка warn, звонки этой ночью пропускаются (без
     * сбоев и тревог).
     */
    private async runCalls(
        domain: string,
        today: string,
        rereadDays: readonly string[],
        result: DayStoreNightlyResult,
        step: (name: string, work: () => Promise<void>) => Promise<void>,
    ): Promise<void> {
        const unavailable = (): boolean =>
            [result.callsTopUp, ...result.callsReread].some(
                item => item?.outcome === DAY_STORE_SYNC_OUTCOME.unavailable,
            );
        await step('дочитка звонков', async () => {
            const topUp = await this.callsTopUps.topUp(domain);
            result.callsTopUp = topUp;
            result.failures.push(
                ...failuresOf([topUp]).map(line => `дочитка звонков ${line}`),
            );
        });
        if (!unavailable()) {
            await step('перечитка звонков', async () => {
                result.callsReread = await this.callsSync.syncDays(
                    domain,
                    rereadDays,
                    BACKGROUND,
                );
                result.failures.push(
                    ...failuresOf(result.callsReread).map(
                        line => `звонки ${line}`,
                    ),
                );
            });
        }
        if (!unavailable()) {
            await step('догон звонков', async () => {
                result.callsCatchUp = await this.catchUp(
                    domain,
                    today,
                    new Set(rereadDays),
                    KPI_DAY_SYNC_SOURCE.calls,
                );
                result.failures.push(
                    ...failuresOf(result.callsCatchUp).map(
                        line => `звонки ${line}`,
                    ),
                );
            });
            return;
        }
        this.logger.warn(
            `${DAY_STORE_LOG_TAG} ${domain} ночь ${today}: телефония недоступна порталу ` +
                '(нет прав или тарифа) — звонки этой ночью пропущены',
        );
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
            `${result.reread.length}, догнано ${result.catchUp.length}; звонки: ` +
            `дочитка ${result.callsTopUp?.outcome ?? 'не выполнена'}, перечитано ` +
            `${result.callsReread.length}, догнано ${result.callsCatchUp.length}; ` +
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

    /** Догон не готовых дней источника (записи или телефония) за 60 дней. */
    private async catchUp(
        domain: string,
        today: string,
        skip: ReadonlySet<string>,
        source: KpiDaySyncSource,
    ): Promise<DayStoreDayResult[]> {
        const portalId = await this.portals.requirePortalId(domain);
        const from = shiftIsoDay(today, -DAY_STORE_CATCH_UP_DAYS_BACK);
        const to = shiftIsoDay(today, -1);
        const states = await this.syncs.listRange(portalId, from, to, source);
        const grace =
            source === KPI_DAY_SYNC_SOURCE.calls
                ? DAY_STORE_CALLS_READY_GRACE_MS
                : 0;
        const days = catchUpDays(
            unreadyDays(domain, states, from, to, grace),
            skip,
        );
        if (!days.length) return [];
        return source === KPI_DAY_SYNC_SOURCE.calls
            ? this.callsSync.syncDays(domain, days, BACKGROUND)
            : this.sync.syncDays(domain, days, BACKGROUND);
    }
}
