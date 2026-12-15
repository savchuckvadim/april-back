import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { portalToday } from '../../../day-store/lib/day-store-clock.util';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_NORM_PERIOD_UNIT,
} from '../constants/plan-days.const';
import { planNormPeriodOf } from '../domain/plan-calendar.util';
import type { PlanPeriodResult } from '../domain/plan-days.types';
import { reconcileNormDrafts } from '../domain/plan-legacy.util';
import { PlanCalcService } from './plan-calc.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsReader } from './plan-fields.reader';
import {
    PlanStateRepository,
    type PlanSyncState,
} from './plan-state.repository';

/** Вход сверки: состояние, автор, принудительно ли, продление замка. */
export interface PlanReconcileRun {
    domain: string;
    portalId: bigint;
    state: PlanSyncState;
    editorUserId: number | null;
    force: boolean;
    onPage: () => Promise<void>;
}

/**
 * Сверка полей пользователя с нормами при повторном включении планов по
 * дням: поле > 0, не равное значению зеркала по нормам ни за текущий
 * месяц, ни за месяц последней записи зеркала, меняли в обход норм (окно
 * планов при выключенной настройке, сам Битрикс) — личная месячная норма
 * со ставкой поля с начала текущего месяца; история не трогается.
 *
 * Последняя запись зеркала не удалась после прошлой сверки (поля могли
 * остаться старыми) — автоматическая сверка ничего не создаёт: старое
 * поле перекрыло бы новую норму. Тревога в журнал; сверить вручную —
 * ручка `import-legacy` (принудительно). Без bitrix-состояния.
 */
@Injectable()
export class PlanFieldsReconciler {
    private readonly logger = new Logger(PlanFieldsReconciler.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly config: PlansConfigService,
        private readonly repository: PlanDaysRepository,
        private readonly states: PlanStateRepository,
        private readonly calc: PlanCalcService,
    ) {}

    async reconcile(run: PlanReconcileRun): Promise<PlanSyncState> {
        const { domain, portalId, state } = run;
        const mirror = await this.states.readMirror(portalId);
        const failedSince =
            mirror.mirrorFailedAt !== null &&
            (state.reconciledAt === null ||
                mirror.mirrorFailedAt > state.reconciledAt);
        if (failedSince && !run.force) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: сверка полей с нормами пропущена — ` +
                    `запись зеркала не удалась ${mirror.mirrorFailedAt}, поля могли ` +
                    'остаться старыми. Сверить вручную: ручка import-legacy.',
                { telegram: true, domain },
            );
            return state;
        }
        const month = planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.month,
            portalToday(domain, new Date()),
        );
        const [config, { bitrix }] = await Promise.all([
            this.config.getConfig(domain),
            this.pbx.init(domain),
        ]);
        const users = await new PlanFieldsReader(bitrix).readAll(run.onPage);
        const userIds = users.map(user => user.userId);
        const monthPlan = (
            from: string,
            to: string,
        ): Promise<PlanPeriodResult> =>
            this.calc.calculate(domain, portalId, {
                userIds,
                from,
                to,
                normsOnly: true,
            });
        const lastMonth =
            mirror.lastMirrorMonth &&
            mirror.lastMirrorMonth !== month.from.slice(0, 7)
                ? planNormPeriodOf(
                      PLAN_NORM_PERIOD_UNIT.month,
                      `${mirror.lastMirrorMonth}-01`,
                  )
                : null;
        const [current, lastMirrored, existing] = await Promise.all([
            monthPlan(month.from, month.to),
            lastMonth ? monthPlan(lastMonth.from, lastMonth.to) : null,
            this.repository.listNorms(portalId),
        ]);
        const drafts = reconcileNormDrafts({
            users,
            config: config.indicators,
            current,
            lastMirrored,
            monthStart: month.from,
            existing,
            createdBy: run.editorUserId,
        });
        const created = await this.repository.createNorms(
            portalId,
            drafts,
            new Date(),
        );
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: сверка полей с нормами — ` +
                `сотрудников с полями ${users.length}, новых личных норм с ${month.from}: ${created}`,
        );
        return { ...state, reconciledAt: new Date().toISOString() };
    }
}
