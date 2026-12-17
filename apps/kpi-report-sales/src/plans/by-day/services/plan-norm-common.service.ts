import { Injectable } from '@nestjs/common';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import {
    inPlanPerimeter,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { toNormDto } from '../domain/plan-days.presenter';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    commonNormChange,
    type PlanCommonNormApplyInput,
} from '../domain/plan-norm-common-apply.util';
import {
    commonNormPreview,
    type PlanCommonNormScope,
} from '../domain/plan-norm-common.util';
import {
    normStatuses,
    PLAN_NORM_FUTURE_STATE,
} from '../domain/plan-norm-status.util';
import type {
    PlanNormApplyCommonPreviewResponseDto,
    PlanNormApplyCommonResponseDto,
} from '../dto/plan-norm-common-response.dto';
import type { PlanNormDto } from '../dto/plan-norms.dto';
import { PlanDaysEditService } from './plan-days-edit.service';
import { PlanDaysQueryService } from './plan-days-query.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanNormChangeRepository } from './plan-norm-change.repository';
import { PlanPeriodService } from './plan-period.service';
import { PlanRosterService } from './plan-roster.service';

/**
 * Одна норма для всех с исключениями (переход с личных норм на общую):
 * предпросмотр «кого заменит, у кого останется своя, кто получит план» и
 * применение одной транзакцией — сверка с предпросмотром по нормам из
 * этой же транзакции, общая версия, личные версии-исключения с той же
 * датой (как действовали у сотрудника в эту дату) и удаление отмеченных
 * будущих личных. Право, периметр и «настройка включена» проверяет
 * контроллер. Без bitrix-состояния.
 */
@Injectable()
export class PlanNormCommonService {
    constructor(
        private readonly periods: PlanPeriodService,
        private readonly repository: PlanDaysRepository,
        private readonly changes: PlanNormChangeRepository,
        private readonly roster: PlanRosterService,
        private readonly edits: PlanDaysEditService,
        private readonly queries: PlanDaysQueryService,
    ) {}

    /** Предпросмотр общей нормы с даты в периметре. Без записи. */
    async preview(
        domain: string,
        perimeter: PlanPerimeter,
        code: PlanIndicatorCode,
        validFrom: string,
    ): Promise<PlanNormApplyCommonPreviewResponseDto> {
        const portalId = await this.periods.portalReady(domain);
        const [norms, scope] = await Promise.all([
            this.repository.listNorms(portalId),
            this.scopeOf(domain, perimeter),
        ]);
        const preview = commonNormPreview(norms, code, validFrom, scope);
        const states = normStatuses(norms, this.periods.today(domain));
        const dto = (norm: PlanNormRecord): PlanNormDto =>
            toNormDto(norm, states.get(norm.id) ?? PLAN_NORM_FUTURE_STATE);
        return {
            validFrom,
            replaced: preview.listed.map(dto),
            othersReplaced: preview.others,
            staysPersonal: preview.stays.map(dto),
            newPlanUserIds: preview.newPlanUserIds,
        };
    }

    /**
     * Общая версия, исключения и удаление будущих — все или ничего: нормы
     * изменились после предпросмотра, у исключения заменять нечего или
     * удалить нельзя — 409 (вне периметра — 403), ничего не записано.
     * Журнал, кэш и зеркало — один раз.
     */
    async apply(
        domain: string,
        perimeter: PlanPerimeter,
        input: PlanCommonNormApplyInput,
    ): Promise<PlanNormApplyCommonResponseDto> {
        const scope = await this.scopeOf(domain, perimeter);
        const today = this.periods.today(domain);
        const { record, mirrorQueued } = await this.edits.editNorms(
            domain,
            input.validFrom,
            (portalId, now) =>
                this.changes.changeNorms(
                    portalId,
                    input.code,
                    norms => commonNormChange(norms, input, scope, today),
                    now,
                ),
        );
        const [common, ...kept] = await this.queries.normDtos(
            domain,
            record.created,
        );
        if (!common) {
            throw new Error('Общая норма не записана');
        }
        return {
            common,
            kept,
            deleted: record.deleted.map(norm =>
                toNormDto(norm, PLAN_NORM_FUTURE_STATE),
            ),
            mirrorQueued,
        };
    }

    /**
     * Кого называть поимённо — сотрудники отделов продаж в периметре; одно
     * и то же у предпросмотра и сверки при применении.
     */
    private async scopeOf(
        domain: string,
        perimeter: PlanPerimeter,
    ): Promise<PlanCommonNormScope> {
        return {
            sales: await this.roster.salesUserIdsOrNull(domain),
            inPerimeter: userId => inPlanPerimeter(perimeter, userId),
        };
    }
}
