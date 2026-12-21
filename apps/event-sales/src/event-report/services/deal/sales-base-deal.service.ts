import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { EventReportContext } from '../context/event-report.context';
import { EEventReportEntityType } from '../init/event-report-init.types';
import {
    EDealRole,
    EventReportEntityFieldsModel,
} from '../entity/event-report-entity-fields.model';
import {
    composeStageId,
    detectEventFromBaseStage,
    getSalesBaseTargetStageCode,
} from './deal-target-stage.calculator';
import { newBaseDealClientFields } from './new-base-deal-client';
import { BaseDealUpdate } from './base-deal-update/base-deal-update.types';
import { baseDealSurveyFields } from './base-deal-update/base-deal-survey-fields';
import {
    reportSaleSources,
    saleSourceDealFields,
} from '../sale-source/sale-source';

/**
 * Ключ batch-команды создания основной сделки: по нему из ответа батча
 * читается id новой сделки (записи о продолжении работы).
 */
export const SET_BASE_DEAL_CMD = 'set_base_deal';

/**
 * Обновление/создание сделки воронки ОП Основная (sales_base).
 *
 * Возвращает идентификатор сделки (реальный либо `$result[set_base_deal]`),
 * чтобы task/list-flow могли сослаться на неё в том же batch.
 *
 * Новая сделка создаётся в основной пачке (на неё ссылаются задача и KPI).
 * Обновление существующей в пачку НЕ кладётся, а копится в
 * {@link pendingUpdate}: его пишет BaseDealUpdateWriter отдельно, после
 * основной пачки — ошибка базы на переполненной строке сделки иначе
 * откатывала задачу, «ОП KPI» и «ОП История» отчёта (gsv, 17.12.2026).
 */
export class SalesBaseDealService {
    private readonly logger = new Logger(SalesBaseDealService.name);
    private pending: BaseDealUpdate | null = null;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Обновление существующей основной, собранное `queue`; null — нечего. */
    get pendingUpdate(): BaseDealUpdate | null {
        return this.pending;
    }

    queue(ctx: EventReportContext): string | null {
        if (ctx.isPostSale) return null;
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!category) {
            this.logger.warn('sales_base category not configured');
            return null;
        }
        if (ctx.isNoCall) return this.queueNoCall(ctx);

        const targetStage = getSalesBaseTargetStageCode({
            category,
            currentStageEvent: detectEventFromBaseStage(
                category,
                ctx.currentBaseDeal?.STAGE_ID,
            ),
            planEventType: ctx.planEventType,
            reportEventType: ctx.reportEventType,
            isResult: ctx.isResult,
            isUnplanned: ctx.isUnplannedPresentation,
            isSuccess: ctx.isSuccessSale,
            isFail: ctx.isFail,
            isNoResult: ctx.isNoResult,
            isNotCa: ctx.isNotCa,
            refineStageOnPlan: ctx.stageRuleSettings.refineStageOnPlan,
        });
        if (!targetStage) {
            this.logger.warn('sales_base target stage not resolved');
            return ctx.currentBaseDeal ? String(ctx.currentBaseDeal.ID) : null;
        }

        const baseFields: Partial<IBXDeal> = {
            ...this.entityFields(ctx),
            ...ctx.ownerLinkFields,
            ...this.saleFields(ctx),
            ...this.failFields(ctx),
            CATEGORY_ID: String(category.bitrixId),
            STAGE_ID: composeStageId(category.bitrixId, targetStage),
            // Продажа по существующей сделке — за её ответственным.
            ASSIGNED_BY_ID: String(ctx.workResponsibleId),
        };

        if (ctx.currentBaseDeal) {
            this.keepUpdate(Number(ctx.currentBaseDeal.ID), baseFields);
            return String(ctx.currentBaseDeal.ID);
        }

        const cmd = SET_BASE_DEAL_CMD;
        this.bitrix.batch.deal.set(cmd, {
            ...baseFields,
            ...newBaseDealClientFields({
                company: ctx.company,
                lead: ctx.lead,
                ownerDeal: ctx.ownerDeal,
                ownerDealContactIds: ctx.ownerDealContactIds,
                planContact: ctx.planContact,
                reportContact: ctx.reportContact,
                baseCategoryId: String(category.bitrixId),
                assignTitle: ctx.baseDealTitleAssign,
            }),
        });
        return `$result[${cmd}]`;
    }

    /**
     * Недозвон (кнопка «Недозвон», решение владельца 15.11.2026): только запись
     * в карточку ТЕКУЩЕЙ основной сделки — без стадии, без смены
     * ответственного и без создания новой сделки. Раньше недозвон шёл общим
     * путём: лестница по типу задачи могла поднять стадию, а клиент без
     * своей открытой сделки получал новую.
     */
    private queueNoCall(ctx: EventReportContext): string | null {
        const deal = ctx.currentBaseDeal;
        if (!deal) return null;
        this.keepUpdate(Number(deal.ID), {
            ...this.entityFields(ctx),
            ...ctx.ownerLinkFields,
        });
        return String(deal.ID);
    }

    private keepUpdate(dealId: number, fields: Partial<IBXDeal>): void {
        this.pending = {
            dealId,
            fields,
            survey: baseDealSurveyFields(this.portal, fields),
        };
    }

    private entityFields(ctx: EventReportContext): Partial<IBXDeal> {
        return new EventReportEntityFieldsModel(
            this.portal,
            ctx,
            EEventReportEntityType.DEAL,
            {
                deal: ctx.currentBaseDeal as Record<string, unknown> | null,
                role: EDealRole.BASE,
            },
        ).toFields() as Partial<IBXDeal>;
    }

    /**
     * Поля продажи из чек-листа (SaleDto): сумма → штатный OPPORTUNITY
     * (+ IS_MANUAL_OPPORTUNITY, иначе Bitrix пересчитает её из товарных
     * позиций), дата первой оплаты → pbx-поле `first_pay_date`
     * (konstructor-реестр; не установлено — молча пропускаем, graceful),
     * источники продажи → `op_sale_source` (коды через запятую; не
     * выбраны — поле не трогаем, поля нет — пропуск).
     */
    private saleFields(ctx: EventReportContext): Record<string, string> {
        if (!ctx.isSuccessSale) return {};
        const sale = ctx.dto.sale;
        const fields: Record<string, string> = {};

        if (typeof sale?.opportunity === 'number' && sale.opportunity > 0) {
            fields['OPPORTUNITY'] = String(sale.opportunity);
            fields['IS_MANUAL_OPPORTUNITY'] = 'Y';
        }

        if (sale?.firstPayDate) {
            const field = this.portal.getEntityFieldByCode(
                'deal',
                'first_pay_date',
            );
            if (field) {
                fields[this.portal.getFieldBitrixId(field)] = sale.firstPayDate;
            }
        }

        const saleSources = reportSaleSources(ctx);
        if (saleSources.length) {
            Object.assign(
                fields,
                saleSourceDealFields(this.portal, saleSources),
            );
        }

        return fields;
    }

    /**
     * Поля отказа для реанимации отказников (sales-hooks/reject-revive):
     * дата следующего звонка после отказа (withPostFail-порталы) + очистка
     * маркеров реанимации — повторный отказ обязан реанимироваться заново
     * через интервал, а не считаться «уже отправленным». Поля не установлены
     * на портале — graceful-пропуск (фича сама молчит).
     */
    private failFields(ctx: EventReportContext): Record<string, string> {
        if (!ctx.isFail) return {};
        const fields: Record<string, string> = {};

        const set = (code: string, value: string) => {
            const field = this.portal.getEntityFieldByCode('deal', code);
            if (field) fields[this.portal.getFieldBitrixId(field)] = value;
        };

        const postFailDate = ctx.dto.fail?.postFailDate;
        if (postFailDate) set('post_fail_date', postFailDate);
        set('op_xo_revive_queued_at', '');
        set('op_xo_revive_sent_at', '');

        return fields;
    }
}
