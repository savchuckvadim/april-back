import { Injectable, Logger } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LOG_TAG,
    type KpiSheetOwnErrorCode,
} from '@lib/kpi-sheet';
import { DayStoreCallsTopUpService } from '../../day-store/calls/services/day-store-calls-top-up.service';
import {
    DAY_STORE_CALLS_READY_GRACE_MS,
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_LOCK_REREAD_KINDS,
} from '../../day-store/constants/day-store.const';
import { describeLockHolder } from '../../day-store/lib/day-store-lock-value.util';
import { unreadyDays } from '../../day-store/lib/day-store-readiness.util';
import type { DayStoreDayResult } from '../../day-store/lib/day-store-sync.types';
import {
    DAY_STORE_TOP_UP_KIND,
    DAY_STORE_TOP_UP_VERDICT,
    readTopUpAttempts,
    throttledTopUpTrusted,
    topUpVerdict,
    type DayStoreTopUpKind,
} from '../../day-store/lib/day-store-top-up-trust.util';
import { DayStoreLockService } from '../../day-store/services/day-store-lock.service';
import { DayStoreTopUpService } from '../../day-store/services/day-store-top-up.service';
import { KpiSheetDeferredError } from '../lib/kpi-sheet-deferred.error';

/** Можно ли верить хранилищу за день. */
export interface KpiSheetDayReadiness {
    /** Записи «ОП KPI» дня готовы — без них строки дня не трогаются. */
    events: boolean;
    /** Почему записи не готовы; готовы — null. */
    notReady: KpiSheetOwnErrorCode | null;
    /** Телефония дня готова — иначе звонки и эфир null (не трогать). */
    calls: boolean;
    /** Готовы 90 дней до дня — «К исполнению» считается. */
    dueReady: boolean;
}

const readySet = (
    domain: string,
    states: readonly KpiDaySyncState[],
    days: readonly string[],
    graceMs = 0,
): Set<string> => {
    const sorted = [...days].sort();
    const unready = new Set(
        unreadyDays(
            domain,
            states,
            sorted[0],
            sorted[sorted.length - 1],
            graceMs,
        ),
    );
    return new Set(days.filter(day => !unready.has(day)));
};

/**
 * Готовность хранилища для листа — то же доверие, что у отчёта (ревью
 * 21.12, rows#0 и rows#3):
 *  - перечитка «Пересчитать» держит замок хранилища — запись откладывается
 *    (`KpiSheetDeferredError`): числа в хранилище ещё старые;
 *  - за запуск — одна дочитка записей (правки прошлых записей), её исход —
 *    по общему правилу `topUpVerdict` (partial, deferred, error, locked —
 *    не верим; throttled — только если последняя попытка удачна); не
 *    верим — строки дней не трогаются; хранилище занято — отложить;
 *  - прошедший день — полная загрузка без ошибки после его конца (у
 *    телефонии — с запасом 2 ч); сегодня — после дочитки звонков (по
 *    тому же правилу);
 *  - «К исполнению» — только при готовых 90 днях до дня.
 */
@Injectable()
export class KpiSheetReadinessService {
    private readonly logger = new Logger(KpiSheetReadinessService.name);

    constructor(
        private readonly syncs: KpiDaySyncRepository,
        private readonly topUps: DayStoreTopUpService,
        private readonly callsTopUps: DayStoreCallsTopUpService,
        private readonly locks: DayStoreLockService,
    ) {}

    async check(
        domain: string,
        portalId: bigint,
        days: readonly string[],
        today: string,
        now: Date = new Date(),
    ): Promise<Map<string, KpiSheetDayReadiness>> {
        const result = new Map<string, KpiSheetDayReadiness>();
        if (!days.length) return result;
        await this.assertNoReread(domain, now);
        const sorted = [...days].sort();
        const from = sorted[0];
        const to = sorted[sorted.length - 1];
        const events = await this.syncs.listRange(
            portalId,
            shiftIsoDay(from, -DAY_STORE_CHECK_DUE_HISTORY_DAYS),
            to,
            KPI_DAY_SYNC_SOURCE.events,
        );
        const calls = await this.syncs.listRange(
            portalId,
            from,
            to,
            KPI_DAY_SYNC_SOURCE.calls,
        );
        const eventsReady = readySet(domain, events, days);
        const callsReady = readySet(
            domain,
            calls,
            days,
            DAY_STORE_CALLS_READY_GRACE_MS,
        );
        const eventsTrusted = await this.trusted(
            domain,
            portalId,
            today,
            DAY_STORE_TOP_UP_KIND.events,
            await this.topUps.topUp(domain, { noLockWait: true }),
        );
        const callsToday = days.includes(today)
            ? await this.trusted(
                  domain,
                  portalId,
                  today,
                  DAY_STORE_TOP_UP_KIND.calls,
                  await this.callsTopUps.topUp(domain, { noLockWait: true }),
              )
            : false;
        for (const day of days) {
            const isToday = day === today;
            const loaded = isToday || eventsReady.has(day);
            result.set(day, {
                events: eventsTrusted && loaded,
                notReady: !eventsTrusted
                    ? KPI_SHEET_ERROR.topUpFailed
                    : loaded
                      ? null
                      : KPI_SHEET_ERROR.dayNotReady,
                calls: isToday ? callsToday : callsReady.has(day),
                dueReady:
                    unreadyDays(
                        domain,
                        events,
                        shiftIsoDay(day, -DAY_STORE_CHECK_DUE_HISTORY_DAYS),
                        shiftIsoDay(day, -1),
                    ).length === 0,
            });
        }
        return result;
    }

    /** Перечитка по просьбе человека держит замок хранилища — отложить. */
    private async assertNoReread(domain: string, now: Date): Promise<void> {
        const holder = await this.locks.holder(domain);
        if (holder && DAY_STORE_LOCK_REREAD_KINDS.includes(holder.kind)) {
            throw new KpiSheetDeferredError(
                `хранилище перечитывается (${describeLockHolder(holder, now)})`,
            );
        }
    }

    /** Верить ли дочитке — общее правило с отчётом; занято — отложить. */
    private async trusted(
        domain: string,
        portalId: bigint,
        today: string,
        kind: DayStoreTopUpKind,
        result: DayStoreDayResult,
    ): Promise<boolean> {
        const verdict = topUpVerdict(result.outcome);
        if (verdict === DAY_STORE_TOP_UP_VERDICT.busy) {
            throw new KpiSheetDeferredError(
                result.message ?? 'замок записи хранилища занят',
            );
        }
        const trusted =
            verdict === DAY_STORE_TOP_UP_VERDICT.trusted ||
            (verdict === DAY_STORE_TOP_UP_VERDICT.recheck &&
                throttledTopUpTrusted(
                    await readTopUpAttempts(this.syncs, portalId, today, kind),
                ));
        if (!trusted) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: дочитка (${kind}) — ${result.outcome}${result.message ? ` (${result.message})` : ''}: хранилищу не верим`,
            );
        }
        return trusted;
    }
}
