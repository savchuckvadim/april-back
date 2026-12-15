import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import { PlanTargetsService } from '../../domain/plan-targets.service';
import { PlanUserFieldsService } from '../../domain/plan-user-fields.service';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_LOCK_PREFIX,
    PLAN_MIRROR_LOCK_TTL_MS,
    PLAN_NORM_PERIOD_UNIT,
} from '../constants/plan-days.const';
import {
    planNormPeriodOf,
    type PlanNormPeriod,
} from '../domain/plan-calendar.util';
import { mirrorWrites } from '../domain/plan-mirror.util';
import { PlanCalcService } from './plan-calc.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsReader } from './plan-fields.reader';
import { PlanLockService } from './plan-lock.service';
import { PlanPeriodService } from './plan-period.service';

/** userId структуры «не важен» — нужен только состав отдела продаж. */
const ROSTER_PROBE_USER_ID = 0;

/** Замок зеркала портала занят — задача повторится (Bull). */
export class PlanMirrorBusyError extends Error {
    constructor(domain: string) {
        super(`Зеркало планов ${domain} уже пишется — повтор позже`);
        this.name = 'PlanMirrorBusyError';
    }
}

/** Итог записи зеркала. */
export interface PlanMirrorOutcome {
    month: string;
    /** Сотрудников, которым записаны отличающиеся поля. */
    updated: number;
}

/**
 * Зеркало планов по дням в поля пользователя `UF_USR_A_SALES_PLAN_*`
 * (обратная совместимость): месячный план текущего месяца портала ПО
 * НОРМАМ (без долей дня и правок — отсутствия и правки живут только в
 * новом расчёте) целым числом в периоде задания плана из конфига
 * (× 1 / 3 / 12). Перед записью поля читаются; пишутся только отличия,
 * только активным сотрудникам, только показатели с нормой.
 *
 * Ростер нормы «для всех» — сотрудники отделов продаж (структура) и все
 * с личными нормами. Один портал — одна запись за раз (замок в Redis вокруг
 * расчёта и записи: крон и правки не перетирают друг друга); занят —
 * `PlanMirrorBusyError`, задача повторится. Перед расчётом — перенос или
 * сверка полей, если нужны: зеркало не затирает поля, изменённые при
 * выключенной настройке. Запись — строгим батчем (ошибка команды — сбой).
 * Работает только в воркере очереди. Без bitrix-состояния.
 */
@Injectable()
export class PlanMirrorService {
    private readonly logger = new Logger(PlanMirrorService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly periods: PlanPeriodService,
        private readonly calc: PlanCalcService,
        private readonly repository: PlanDaysRepository,
        private readonly config: PlansConfigService,
        private readonly structure: BxDepartmentStructureService,
        private readonly locks: PlanLockService,
    ) {}

    /** Границы текущего месяца портала. */
    currentMonth(domain: string, now: Date = new Date()): PlanNormPeriod {
        return planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.month,
            this.periods.today(domain, now),
        );
    }

    /** Записать отличия; сбой Битрикса — исключение (повтор задачи). */
    async mirror(
        domain: string,
        userIds: readonly number[] | null,
        codes: readonly PlanIndicatorCode[],
        now: Date = new Date(),
    ): Promise<PlanMirrorOutcome> {
        const month = this.currentMonth(domain, now);
        const lock = await this.locks.acquire(
            `${PLAN_MIRROR_LOCK_PREFIX}:${domain}`,
            PLAN_MIRROR_LOCK_TTL_MS,
        );
        if (!lock) throw new PlanMirrorBusyError(domain);
        try {
            const portalId = await this.periods.portalReady(domain);
            const ids = userIds
                ? [...new Set(userIds)]
                : await this.rosterOf(domain, portalId);
            const updated = await this.write(
                domain,
                portalId,
                ids,
                codes,
                month,
            );
            return { month: month.from.slice(0, 7), updated };
        } finally {
            await this.locks.release(lock);
        }
    }

    private async write(
        domain: string,
        portalId: bigint,
        userIds: number[],
        codes: readonly PlanIndicatorCode[],
        month: PlanNormPeriod,
    ): Promise<number> {
        if (!userIds.length || !codes.length) return 0;
        const [plans, config, { bitrix }] = await Promise.all([
            this.calc.calculate(domain, portalId, {
                userIds,
                codes,
                from: month.from,
                to: month.to,
                normsOnly: true,
            }),
            this.config.getConfig(domain),
            this.pbx.init(domain),
        ]);
        const fields = await new PlanFieldsReader(bitrix).readByIds(userIds);
        const items = mirrorWrites(plans, fields, config.indicators);
        if (!items.length) return 0;
        await new PlanUserFieldsService(
            domain,
            this.pbx,
            bitrix,
        ).ensureInstalled();
        const updated = await new PlanTargetsService(bitrix).saveTargets(
            items,
            {
                strict: true,
            },
        );
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало ${month.from}..${month.to} в поля — ` +
                `сотрудников ${updated}, полей ${items.length}`,
        );
        return updated;
    }

    /** Ростер: отделы продаж и все с личными нормами. */
    private async rosterOf(
        domain: string,
        portalId: bigint,
    ): Promise<number[]> {
        const [sales, personal] = await Promise.all([
            this.salesUserIds(domain),
            this.repository.personalNormUserIds(portalId),
        ]);
        return [...new Set([...sales, ...personal])].sort((a, b) => a - b);
    }

    private async salesUserIds(domain: string): Promise<number[]> {
        const { salesDepartments } = await this.structure.getStructure(
            domain,
            EDepartamentGroup.sales,
            ROSTER_PROBE_USER_ID,
        );
        return (salesDepartments ?? [])
            .flatMap(sales =>
                (sales.allUsers ?? []).map(user => Number(user.ID)),
            )
            .filter(id => Number.isInteger(id) && id > 0);
    }
}
