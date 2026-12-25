import { Injectable, Logger } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiDaySyncRepository,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LOG_TAG,
    type KpiSheetOwnErrorCode,
} from '@lib/kpi-sheet';
import {
    DAY_STORE_CALLS_READY_GRACE_MS,
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_LOCK_REREAD_KINDS,
} from '../../day-store/constants/day-store.const';
import { portalHourStart } from '../../day-store/lib/day-store-clock.util';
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
import { DAY_STORE_TOP_UP_TRIGGER } from '../../day-store/metrics';
import { DayStoreLockService } from '../../day-store/services/day-store-lock.service';
import { DayStoreTopUpRegistry } from '../../day-store/services/day-store-top-up-registry.service';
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

/** Дни, которым не поверили из-за неудачной дочитки: джобу повторить. */
export interface KpiSheetTopUpRetry {
    days: string[];
    reason: string;
}

/** Готовность дней запуска и нужен ли повтор джобы. */
export interface KpiSheetReadiness {
    days: Map<string, KpiSheetDayReadiness>;
    /** Дочитка не удалась, а ждать следующего часа нельзя — повтор; иначе null. */
    retry: KpiSheetTopUpRetry | null;
}

/** Как поступать с неудачной дочиткой. */
export interface KpiSheetReadinessOptions {
    /**
     * Повторить джобу (5 минут, до 3 раз), если дочитка не удалась. Ночь и
     * кнопка — да; ежечасная сегодняшняя строка — нет: её повторит
     * следующий час.
     */
    retryFailedTopUp: boolean;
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

/** Дни, полная загрузка которых закончилась не раньше `since` (без ошибки). */
const freshDays = (
    states: readonly KpiDaySyncState[],
    since: Date,
): Set<string> =>
    new Set(
        states
            .filter(
                state =>
                    state.status === KPI_DAY_SYNC_STATUS.ok &&
                    state.syncedAt !== null &&
                    state.syncedAt.getTime() >= since.getTime(),
            )
            .map(state => state.day),
    );

/**
 * Готовность хранилища для листа — то же доверие, что у отчёта (ревью
 * 21.12, rows#0 и rows#3):
 *  - перечитка «Пересчитать» держит замок хранилища — запись откладывается
 *    (`KpiSheetDeferredError`): числа в хранилище ещё старые;
 *  - за запуск — одна дочитка записей (правки прошлых записей; через общий
 *    реестр полётов — присоединяется к идущей дочитке отчёта или
 *    расписания), её исход —
 *    по общему правилу `topUpVerdict` (partial, deferred, error, locked —
 *    не верим; throttled — только если последняя попытка удачна);
 *    хранилище занято — отложить;
 *  - дочитке не верим — прошедшему дню всё равно верим, если его полная
 *    загрузка закончилась после местной полуночи сегодня (ночная перечитка
 *    его уже покрыла: ночь 04:30 не зависит от сбойной дочитки, ревью
 *    numbers#0); остальные дни не трогаются и — кроме ежечасной
 *    сегодняшней строки — джоба повторяется (`retry`), а не теряется;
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
        private readonly topUps: DayStoreTopUpRegistry,
        private readonly locks: DayStoreLockService,
    ) {}

    async check(
        domain: string,
        portalId: bigint,
        days: readonly string[],
        today: string,
        now: Date,
        options: KpiSheetReadinessOptions,
    ): Promise<KpiSheetReadiness> {
        const result = new Map<string, KpiSheetDayReadiness>();
        if (!days.length) return { days: result, retry: null };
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
        const eventsDistrust = await this.distrust(
            domain,
            portalId,
            today,
            DAY_STORE_TOP_UP_KIND.events,
            await this.topUps
                .of(DAY_STORE_TOP_UP_KIND.events)
                .start(domain, DAY_STORE_TOP_UP_TRIGGER.sheet),
        );
        const callsToday = days.includes(today)
            ? (await this.distrust(
                  domain,
                  portalId,
                  today,
                  DAY_STORE_TOP_UP_KIND.calls,
                  await this.topUps
                      .of(DAY_STORE_TOP_UP_KIND.calls)
                      .start(domain),
              )) === null
            : false;
        const fresh = freshDays(events, portalHourStart(domain, today, 0));
        const distrusted: string[] = [];
        for (const day of days) {
            const isToday = day === today;
            const loaded = isToday || eventsReady.has(day);
            const trusted =
                eventsDistrust === null || (!isToday && fresh.has(day));
            if (loaded && !trusted) distrusted.push(day);
            result.set(day, {
                events: trusted && loaded,
                notReady: !loaded
                    ? KPI_SHEET_ERROR.dayNotReady
                    : trusted
                      ? null
                      : KPI_SHEET_ERROR.topUpFailed,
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
        const retry =
            options.retryFailedTopUp && eventsDistrust && distrusted.length
                ? { days: distrusted, reason: eventsDistrust }
                : null;
        return { days: result, retry };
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

    /**
     * Почему не верим дочитке (общее правило с отчётом); верим — null;
     * занято — отложить джобу.
     */
    private async distrust(
        domain: string,
        portalId: bigint,
        today: string,
        kind: DayStoreTopUpKind,
        result: DayStoreDayResult,
    ): Promise<string | null> {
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
        if (trusted) return null;
        const reason = `дочитка (${kind}) — ${result.outcome}${result.message ? ` (${result.message})` : ''}`;
        this.logger.warn(
            `${KPI_SHEET_LOG_TAG} ${domain}: ${reason}: хранилищу не верим`,
        );
        return reason;
    }
}
