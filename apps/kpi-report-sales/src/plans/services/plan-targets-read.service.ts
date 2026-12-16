import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PLAN_INDICATOR_CODE_LIST } from '../constants/plan-indicators.const';
import { PlanTargetsService } from '../domain/plan-targets.service';
import type { PlanUserTargetsDto } from '../dto/plan-targets.dto';
import { PLAN_DAYS_LOG_TAG } from '../by-day/constants/plan-days.const';
import { planFieldOverflowAlert } from '../by-day/constants/plan-mirror.const';
import {
    mirrorOverflows,
    mirrorPeriods,
    normTargetsOf,
} from '../by-day/domain/plan-mirror.util';
import { PlanPeriodService } from '../by-day/services/plan-period.service';
import { PlansConfigService } from './plans-config.service';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Планы для старого окна (`targets/get`):
 *  - планы по дням выключены — как на проде: поля пользователя одним
 *    `user.get`;
 *  - включены — то же число, что запишет зеркало: план ТЕКУЩЕГО периода
 *    задания плана (месяц, квартал или год из конфига) по нормам, без
 *    долей дня и правок, целым (после «Сохранить» старое окно сразу видит
 *    новое значение — журнал применяется до расчёта); нормы нет — null.
 *    Значение больше потолка integer-поля (2³¹ − 1) — null с warn и
 *    тревогой (старое окно такое не сохранит, зеркало не запишет).
 *    Сбой расчёта — поля пользователя с warn.
 * Без bitrix-состояния: инстанс Битрикса — на вызов.
 */
@Injectable()
export class PlanTargetsReadService {
    private readonly logger = new Logger(PlanTargetsReadService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly periods: PlanPeriodService,
        private readonly config: PlansConfigService,
    ) {}

    async get(
        domain: string,
        userIds: readonly number[],
    ): Promise<PlanUserTargetsDto[]> {
        if (await this.periods.enabled(domain)) {
            try {
                return await this.byNorms(domain, userIds);
            } catch (error) {
                this.logger.warn(
                    `${PLAN_DAYS_LOG_TAG} ${domain}: план по нормам для старого окна не посчитан — ` +
                        `${messageOf(error)}; отдаются поля пользователя`,
                );
            }
        }
        const { bitrix } = await this.pbx.init(domain);
        return new PlanTargetsService(bitrix).getTargets([...userIds]);
    }

    /** План текущего периода задания плана по нормам, как у зеркала. */
    private async byNorms(
        domain: string,
        userIds: readonly number[],
    ): Promise<PlanUserTargetsDto[]> {
        const ids = [...new Set(userIds.filter(id => id > 0))];
        if (!ids.length) return [];
        const config = await this.config.getConfig(domain);
        const periods = mirrorPeriods(
            config.indicators,
            PLAN_INDICATOR_CODE_LIST,
            this.periods.today(domain),
        );
        const plans = await this.periods.calculateEach(
            domain,
            periods.map(period => ({
                userIds: ids,
                codes: period.codes,
                from: period.from,
                to: period.to,
                normsOnly: true,
            })),
        );
        const overflows = mirrorOverflows(plans);
        if (overflows.length) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${planFieldOverflowAlert(domain, 'targets', overflows)}`,
                { telegram: true, domain },
            );
        }
        return normTargetsOf(ids, PLAN_INDICATOR_CODE_LIST, plans);
    }
}
