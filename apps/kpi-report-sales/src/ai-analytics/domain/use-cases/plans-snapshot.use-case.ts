/**
 * Снимок планов руководителя 1-го числа (план Фазы 2, поток 14a; план 4.9
 * «цель G: план руководителя → override → цель уровня → медиана полосы»).
 *
 * Цели живут в UF-полях сотрудника и меняются в любой день, поэтому месяц
 * фиксируется снимком: цель месяца не переезжает задним числом, а история
 * планов копится сама (код реестра `plan_snapshot_history`). Повторный тик
 * снимок НЕ перезаписывает — иначе правка плана 20-го числа переписала бы
 * цель, по которой месяц уже считался.
 *
 * Санити цели: если за окно фактов план выполняют меньше трети сотрудников,
 * снимок несёт флаг «план = пожелание» — это не оценка людей, а сообщение
 * руководителю, что цель не связана с фактом.
 *
 * `@Injectable` без bitrix-состояния: планы читает PlansLoader (инстанс
 * Битрикс берётся на вызов через PBXService.init → new PlanTargetsService).
 */
import { Injectable, Logger } from '@nestjs/common';
import { AI_ANALYTICS_SNAPSHOT_TYPE } from '@lib/sales-ai-analytics';
import type { ManagerPlanTarget, PlanSnapshot } from '@lib/sales-ai-analytics';
import {
    AI_PLANS_SKIP_REASONS,
    AI_PLANS_WISH,
} from '../../constants/ai-passport.const';
import { PlansLoader } from '../loaders/plans.loader';
import {
    PLAN_INDICATOR_CODES,
    PLAN_NORM_PERIOD_UNIT,
    planNormPeriodOf,
    type PlanPeriodType,
} from '../../../plans';
import { periodTypeOf } from '../../../plans/by-day/domain/plan-legacy.util';
import {
    comparablePlanTarget,
    isMonthlyPlanSnapshot,
} from './plans-snapshot-monthly.util';
import {
    factMonthKeys,
    monthSalesOf,
    planTargetsOf,
    planWish,
    toPlanTarget,
    type PlanWishResult,
} from './plans-snapshot.util';
import { AiAnalyticsSnapshotStore } from '../../store/ai-analytics-snapshot.store';

export {
    factMonthKeys,
    monthSalesOf,
    planTargetsOf,
    planWish,
    toPlanTarget,
} from './plans-snapshot.util';
export type { PlanCheckRow, PlanWishResult } from './plans-snapshot.util';

/** Что нужно снимку планов от прогона конвейера. */
export interface PlansSnapshotInput {
    domain: string;
    /** Месяц снимка 'YYYY-MM'. */
    monthKey: string;
    /** День снятия 'YYYY-MM-DD' в TZ портала. */
    day: string;
    managerIds: readonly number[];
    calcVersion: string;
    paramsVersion: string;
    inputsHash: string;
    /** Момент прогона ISO (время параметром, не `new Date()` внутри). */
    generatedAt: string;
    now: Date;
    /** Перезаписать снимок месяца (ручной пересчёт). */
    forceRefresh?: boolean;
}

/** Итог шага: снимок, число записей и причина пропуска. */
export interface PlansSnapshotResult {
    snapshot: PlanSnapshot | null;
    written: number;
    bitrixCalls: number;
    skipped: string | null;
}

@Injectable()
export class PlansSnapshotUseCase {
    private readonly logger = new Logger(PlansSnapshotUseCase.name);

    constructor(
        private readonly plans: PlansLoader,
        private readonly snapshots: AiAnalyticsSnapshotStore,
    ) {}

    /** Снять цели месяца и записать снимок (повтор — без перезаписи). */
    async capture(input: PlansSnapshotInput): Promise<PlansSnapshotResult> {
        if (!input.managerIds.length) {
            return skip(AI_PLANS_SKIP_REASONS.noRoster);
        }
        const existing = await this.existing(input);
        if (existing && !input.forceRefresh) {
            return {
                snapshot: existing,
                written: 0,
                bitrixCalls: 0,
                skipped: AI_PLANS_SKIP_REASONS.alreadyCaptured,
            };
        }
        const loaded = await this.plans.loadPlans(
            input.domain,
            input.managerIds,
            {
                forceRefresh: true,
                // Планы по дням: цель месяца снимка — план этого месяца.
                period: planNormPeriodOf(
                    PLAN_NORM_PERIOD_UNIT.month,
                    `${input.monthKey}-01`,
                ),
            },
        );
        if (!loaded.ok) {
            this.logger.warn(
                `Снимок планов ${input.domain} ${input.monthKey} не сделан: ` +
                    `${loaded.error ?? 'портал не ответил'}`,
            );
            return skip(AI_PLANS_SKIP_REASONS.notRead);
        }
        const managers = loaded.managers.map(toPlanTarget);
        // Планы по дням: цели — месячные планы; старые снимки санити
        // приводит к месячной ставке по периоду показателя «Продажи».
        const monthly = loaded.managers.some(row => row.planPeriod);
        const salesPeriod = periodTypeOf(
            loaded.config ?? [],
            PLAN_INDICATOR_CODES.sales_count,
        );
        const snapshot: PlanSnapshot = {
            monthKey: input.monthKey,
            takenOn: input.day,
            managers,
            factMonths: factMonthKeys(input.monthKey, AI_PLANS_WISH.factMonths),
            ...(await this.wish(input, managers, monthly, salesPeriod)),
            ...(monthly ? { targetsMonthly: true } : {}),
        };
        await this.snapshots.upsert<PlanSnapshot>({
            domain: input.domain,
            type: AI_ANALYTICS_SNAPSHOT_TYPE.plan,
            periodKey: input.monthKey,
            managerId: null,
            calcVersion: input.calcVersion,
            paramsVersion: input.paramsVersion,
            inputsHash: input.inputsHash,
            generatedAt: input.generatedAt,
            payload: snapshot,
        });

        return { snapshot, written: 1, bitrixCalls: 1, skipped: null };
    }

    /** Снимок месяца уже есть? (идемпотентность повторного тика). */
    private async existing(
        input: PlansSnapshotInput,
    ): Promise<PlanSnapshot | null> {
        const records = await this.snapshots.findByKeys(
            input.domain,
            AI_ANALYTICS_SNAPSHOT_TYPE.plan,
            { periodKeys: [input.monthKey] },
        );
        const latest = records[records.length - 1];

        return latest ? (latest.payload as PlanSnapshot) : null;
    }

    /** Санити цели по трём прошлым месяцам: факты × планы тех месяцев. */
    private async wish(
        input: PlansSnapshotInput,
        managers: readonly ManagerPlanTarget[],
        monthly: boolean,
        salesPeriod: PlanPeriodType,
    ): Promise<PlanWishResult> {
        const monthKeys = factMonthKeys(
            input.monthKey,
            AI_PLANS_WISH.factMonths,
        );
        const [facts, plans] = await Promise.all([
            this.snapshots.findByKeys(
                input.domain,
                AI_ANALYTICS_SNAPSHOT_TYPE.managerMonth,
                { periodKeys: monthKeys },
            ),
            this.snapshots.findByKeys(
                input.domain,
                AI_ANALYTICS_SNAPSHOT_TYPE.plan,
                { periodKeys: monthKeys },
            ),
        ]);
        const targets = new Map<string, number | null>();
        for (const manager of managers) {
            for (const monthKey of monthKeys) {
                targets.set(`${manager.managerId}|${monthKey}`, manager.sales);
            }
        }
        for (const record of plans) {
            const recordMonthly = isMonthlyPlanSnapshot(record.payload);
            for (const target of planTargetsOf(record.payload)) {
                targets.set(
                    `${target.managerId}|${record.periodKey}`,
                    comparablePlanTarget(
                        target.sales,
                        recordMonthly,
                        monthly,
                        salesPeriod,
                    ),
                );
            }
        }

        return planWish(
            facts.flatMap(record => {
                const sales = monthSalesOf(record.payload);
                if (sales === null || !record.managerId) return [];
                return [
                    {
                        managerId: record.managerId,
                        monthKey: record.periodKey,
                        sales,
                        target:
                            targets.get(
                                `${record.managerId}|${record.periodKey}`,
                            ) ?? null,
                    },
                ];
            }),
        );
    }
}

/** Пропуск шага: снимок не пишется, причина уезжает в журнал прогона. */
function skip(reason: string): PlansSnapshotResult {
    return { snapshot: null, written: 0, bitrixCalls: 0, skipped: reason };
}
