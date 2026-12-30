import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { IPCategory } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { EventReportContext } from '../context/event-report.context';
import { EEventReportEntityType } from '../init/event-report-init.types';
import {
    EDealRole,
    EventReportEntityFieldsModel,
} from '../entity/event-report-entity-fields.model';
import { EVENT_REPORT_EVENT_TYPE } from '../../types/event-report.event-codes';
import { composeStageId } from './deal-target-stage.calculator';
import { TMC_DEAL_LINK_FIELD } from './tmc-deal-link-fields.const';
import {
    TMC_REQUEST_OUTCOME,
    TmcRequestOutcome,
    tmcRequestOutcomeOf,
    tmcRequestStageId,
} from './tmc-request-outcome';

/**
 * Воронка tmc_base в отчёте отдела продаж — сделка ТМЦ идёт за своей
 * презентацией.
 *
 * Сценарии (см. event-report-service-map.md «Блок 1 / tmc_base»):
 *  - отчёт по презентации заявки → стадия по итогу ({@link tmcRequestOutcomeOf}):
 *    проведена либо не состоялась;
 *  - план «Презентация» по согласованной заявке → «Презентация назначена»
 *    и ссылки на основную и pres-сделку.
 *
 * Итог важнее плана: отчитались по презентации и тут же назначили
 * следующую — заявка выполнена, к новой презентации сделка ТМЦ не
 * перевешивается.
 *
 * ОТВЕТСТВЕННОГО сделки ТМЦ отчёт не меняет: это работа сотрудника ТМЦ, по
 * нему считаются его показатели и к нему возвращается клиент кнопкой
 * «в ТМ». Менеджер ОП записан рядом, в `manager_op`.
 */
export class TmcDealService {
    private readonly logger = new Logger(TmcDealService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /**
     * `newPresDealRef` / `baseDealRef` — id либо ссылка `$result[...]` на
     * сделку, которую создаёт эта же пачка.
     */
    queue(
        ctx: EventReportContext,
        newPresDealRef: string | null,
        baseDealRef: string | null = null,
    ): void {
        if (ctx.isNeedReturnToTmc || ctx.isNoCall) return;

        const outcome = tmcRequestOutcomeOf(ctx);
        const reportedDeal = outcome
            ? (ctx.currentTmcFromPresentation ?? ctx.currentTmcDeal)
            : null;
        const plannedDeal =
            !reportedDeal &&
            newPresDealRef &&
            ctx.planEventType === EVENT_REPORT_EVENT_TYPE.presentation
                ? ctx.currentTmcDeal
                : null;
        if (!reportedDeal && !plannedDeal) return;

        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.tmc_base,
        );
        if (!category) {
            this.logger.warn('tmc_base category not configured');
            return;
        }

        if (reportedDeal && outcome) {
            this.queueOutcome(ctx, category, reportedDeal, outcome);
        } else if (plannedDeal && newPresDealRef) {
            this.queuePlanned(ctx, category, plannedDeal, {
                presentation: newPresDealRef,
                base: baseDealRef ?? this.idOf(ctx.currentBaseDeal),
            });
        }
    }

    /** Итог презентации → стадия сделки ТМЦ. */
    private queueOutcome(
        ctx: EventReportContext,
        category: IPCategory,
        deal: IBXDeal,
        outcome: TmcRequestOutcome,
    ): void {
        const stageId = this.stageId(category, outcome);
        if (!stageId) return;
        this.bitrix.batch.deal.update(`close_tmc_${deal.ID}`, Number(deal.ID), {
            ...this.entityFields(ctx, deal),
            STAGE_ID: stageId,
        });
    }

    /** Заявка согласована: «Презентация назначена» и ссылки на работу ОП. */
    private queuePlanned(
        ctx: EventReportContext,
        category: IPCategory,
        deal: IBXDeal,
        links: { presentation: string; base: string | null },
    ): void {
        const stageId = this.stageId(category, TMC_REQUEST_OUTCOME.planned);
        const managerOp = String(ctx.planResponsibleId);
        this.bitrix.batch.deal.update(
            `update_tmc_to_pres_${deal.ID}`,
            Number(deal.ID),
            {
                ...this.entityFields(ctx, deal),
                CATEGORY_ID: String(category.bitrixId),
                ...(stageId ? { STAGE_ID: stageId } : {}),
                // Основная неизвестна — прежнюю ссылку не затираем.
                ...(links.base
                    ? { [TMC_DEAL_LINK_FIELD.toBaseSales]: links.base }
                    : {}),
                [TMC_DEAL_LINK_FIELD.toPresentationSales]: links.presentation,
                [TMC_DEAL_LINK_FIELD.lastPresDoneResponsible]: managerOp,
                [TMC_DEAL_LINK_FIELD.managerOp]: managerOp,
            },
        );
    }

    /** Полная стадия под исход; нет на портале — предупреждение и `null`. */
    private stageId(
        category: IPCategory,
        outcome: TmcRequestOutcome,
    ): string | null {
        const stage = tmcRequestStageId(category, outcome);
        if (!stage) {
            this.logger.warn(
                `tmc_base: стадия под исход «${outcome}» не найдена на портале`,
            );
            return null;
        }
        return composeStageId(category.bitrixId, stage);
    }

    private entityFields(
        ctx: EventReportContext,
        deal: IBXDeal,
    ): Partial<IBXDeal> {
        return new EventReportEntityFieldsModel(
            this.portal,
            ctx,
            EEventReportEntityType.DEAL,
            {
                deal: deal as Record<string, unknown>,
                role: EDealRole.TMC,
            },
        ).toFields() as Partial<IBXDeal>;
    }

    private idOf(deal: IBXDeal | null): string | null {
        return deal?.ID ? String(deal.ID) : null;
    }
}
