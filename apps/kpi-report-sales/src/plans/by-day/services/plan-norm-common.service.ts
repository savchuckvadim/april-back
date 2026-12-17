import { Injectable } from '@nestjs/common';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import {
    inPlanPerimeter,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { toNormDto } from '../domain/plan-days.presenter';
import {
    commonNormDrafts,
    commonNormPreview,
    type PlanCommonNormInput,
} from '../domain/plan-norm-common.util';
import {
    normStatuses,
    PLAN_NORM_FUTURE_STATE,
} from '../domain/plan-norm-status.util';
import type {
    PlanNormApplyCommonPreviewResponseDto,
    PlanNormApplyCommonResponseDto,
} from '../dto/plan-norm-common.dto';
import { PlanDaysEditService } from './plan-days-edit.service';
import { PlanDaysQueryService } from './plan-days-query.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanPeriodService } from './plan-period.service';
import { PlanRosterService } from './plan-roster.service';

/**
 * Одна норма для всех с исключениями (переход с личных норм на общую):
 * предпросмотр «кого заменит» и применение одной транзакцией — общая
 * версия и личные версии-исключения с той же датой (как действовали у
 * сотрудника в эту дату). Право, периметр и «настройка включена»
 * проверяет контроллер. Без bitrix-состояния.
 */
@Injectable()
export class PlanNormCommonService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly roster: PlanRosterService,
        private readonly edits: PlanDaysEditService,
        private readonly queries: PlanDaysQueryService,
    ) {}

    /**
     * Чьи личные нормы общая заменит с даты: поимённо — сотрудники продаж
     * в периметре, остальные — числом. Без записи.
     */
    async preview(
        domain: string,
        perimeter: PlanPerimeter,
        code: PlanIndicatorCode,
        validFrom: string,
    ): Promise<PlanNormApplyCommonPreviewResponseDto> {
        const portalId = await this.periods.portalReady(domain);
        const [norms, sales] = await Promise.all([
            this.repository.listNorms(portalId),
            this.roster.salesUserIdsOrNull(domain),
        ]);
        const { listed, others } = commonNormPreview(
            norms,
            code,
            validFrom,
            sales,
            userId => inPlanPerimeter(perimeter, userId),
        );
        const states = normStatuses(norms, this.periods.today(domain));
        return {
            validFrom,
            replaced: listed.map(norm =>
                toNormDto(norm, states.get(norm.id) ?? PLAN_NORM_FUTURE_STATE),
            ),
            othersReplaced: others,
        };
    }

    /**
     * Общая версия и исключения — все или ничего (у исключения заменять
     * нечего — 409, ничего не создано). Журнал, кэш и зеркало — один раз.
     */
    async apply(
        domain: string,
        input: PlanCommonNormInput,
    ): Promise<PlanNormApplyCommonResponseDto> {
        const { record, mirrorQueued } = await this.edits.addNormDrafts(
            domain,
            input.validFrom,
            norms => commonNormDrafts(norms, input),
        );
        const [common, ...kept] = await this.queries.normDtos(domain, record);
        if (!common) {
            throw new Error('Общая норма не записана');
        }
        return { common, kept, mirrorQueued };
    }
}
