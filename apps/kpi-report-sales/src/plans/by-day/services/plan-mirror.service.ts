import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import { PlanTargetsService } from '../../domain/plan-targets.service';
import { PlanUserFieldsService } from '../../domain/plan-user-fields.service';
import type { PlanTargetSaveItemDto } from '../../dto/plan-targets.dto';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_NORM_PERIOD_UNIT,
} from '../constants/plan-days.const';
import { planNormPeriodOf } from '../domain/plan-calendar.util';
import { mirrorFieldValue, periodTypeOf } from '../domain/plan-legacy.util';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanPeriodService } from './plan-period.service';

/** Кого зеркалить: перечисленных сотрудников или ростер портала. */
export type PlanMirrorTarget =
    | { userIds: readonly number[] }
    | { roster: true };

/** userId структуры «не важен» — нужен только состав отдела продаж. */
const ROSTER_PROBE_USER_ID = 0;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Зеркало планов по дням в поля пользователя `UF_USR_A_SALES_PLAN_*`
 * (обратная совместимость, решение владельца 15.12.2026): после правки,
 * задевающей текущий месяц, действующий месячный план сотрудника по
 * показателю пишется в его поле в периоде задания плана из конфига
 * (`mirrorFieldValue`: месяц × 1 / 3 / 12), — всё, что читает поля
 * напрямую (старые места кода, сам Битрикс), видит актуальный план, а
 * выключение настройки планов не теряет.
 *
 * Ростер для нормы «для всех» — сотрудники отделов продаж (структура
 * портала) и все, у кого есть личные нормы. Запись — тем же путём, что
 * у прежнего окна планов: доустановка полей + один user.update на
 * сотрудника батчем. Ошибка зеркала НЕ ломает сохранение в базе: только
 * warn в журнал. Без bitrix-состояния: инстанс — на вызов.
 */
@Injectable()
export class PlanMirrorService {
    private readonly logger = new Logger(PlanMirrorService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly config: PlansConfigService,
        private readonly structure: BxDepartmentStructureService,
    ) {}

    /** Границы текущего месяца портала. */
    currentMonth(domain: string, now: Date = new Date()) {
        return planNormPeriodOf(
            PLAN_NORM_PERIOD_UNIT.month,
            this.periods.today(domain, now),
        );
    }

    /** Записать месячные планы в поля; возвращает число сотрудников. */
    async mirror(
        domain: string,
        target: PlanMirrorTarget,
        codes: readonly PlanIndicatorCode[],
        now: Date = new Date(),
    ): Promise<number> {
        try {
            const userIds = await this.userIdsOf(domain, target);
            if (!userIds.length || !codes.length) return 0;
            const month = this.currentMonth(domain, now);
            const [result, config] = await Promise.all([
                this.periods.calculate(domain, {
                    userIds,
                    codes,
                    from: month.from,
                    to: month.to,
                }),
                this.config.getConfig(domain),
            ]);
            const items: PlanTargetSaveItemDto[] = result.users.flatMap(user =>
                user.values.map(value => ({
                    userId: user.userId,
                    code: value.code,
                    value: mirrorFieldValue(
                        value.plan,
                        periodTypeOf(config.indicators, value.code),
                    ),
                })),
            );
            const { bitrix } = await this.pbx.init(domain);
            await new PlanUserFieldsService(
                domain,
                this.pbx,
                bitrix,
            ).ensureInstalled();
            const updated = await new PlanTargetsService(bitrix).saveTargets(
                items,
            );
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало ${month.from}..${month.to} в поля — ` +
                    `сотрудников ${updated}, показатели ${codes.join(', ')}`,
            );
            return updated;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало планов в поля пользователя не записано — ${messageOf(error)}`,
            );
            return 0;
        }
    }

    private async userIdsOf(
        domain: string,
        target: PlanMirrorTarget,
    ): Promise<number[]> {
        if ('userIds' in target) return [...new Set(target.userIds)];
        const portalId = await this.repository.requirePortalId(domain);
        const [sales, personal] = await Promise.all([
            this.salesUserIds(domain),
            this.repository.personalNormUserIds(portalId),
        ]);
        return [...new Set([...sales, ...personal])].sort((a, b) => a - b);
    }

    /** Сотрудники отделов продаж; структура не прочиталась — пусто + warn. */
    private async salesUserIds(domain: string): Promise<number[]> {
        try {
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
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: структура отделов продаж не прочитана — зеркало только по личным нормам: ${messageOf(error)}`,
            );
            return [];
        }
    }
}
