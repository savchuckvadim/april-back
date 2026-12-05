import { Injectable, Logger } from '@nestjs/common';
import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
} from '@lib/queue';
import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import { SalesBatchGroupBuffer } from '../../../shared/batch';
import { KpiListFlowService } from '../../../shared/kpi-list-flow/services/kpi-list-flow.service';
import { composeStageId } from '../../../event-report/services/deal/deal-target-stage.calculator';
import { findSalesBaseStage } from '../../../sales-hooks/lead-to-work/lib/xo-takeover-notice';
import { EventDocumentWriteError } from '../../lib/event-document-write.error';
import { INVOICE_PAYMENT_CMD } from '../constants/invoice-payment.const';
import { buildInvoicePaymentFields } from '../lib/invoice-payment-fields';
import { buildInvoicePaymentKpi } from '../lib/invoice-payment-kpi';
import { resolvePaymentStageMove } from '../lib/invoice-payment-stage';
import {
    buildInvoicePaymentComment,
    buildInvoicePaymentMessage,
} from '../lib/invoice-payment-texts';

const positiveOrNull = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Поток «Счёт оплачен» (оплата из 1С): стадия «Оплачен», поля оплаты в сделке
 * и компании, «ОП KPI» и «ОП История», комментарий в ленту сделки и личное
 * сообщение ответственному менеджеру. Отмена оплаты: поля очищаются, в ленту
 * и менеджеру уходит сообщение, стадия не двигается, строки списков остаются.
 *
 * Компания и ответственный берутся из самой сделки в момент события.
 */
@Injectable()
export class InvoicePaymentUseCase {
    private readonly logger = new Logger(InvoicePaymentUseCase.name);

    constructor(private readonly pbx: PBXService) {}

    /**
     * @throws EventDocumentWriteError сбой на записи: часть команд могла
     *   выполниться, повторять событие автоматически нельзя.
     */
    async execute(event: SalesInvoicePaymentJobData): Promise<void> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(
            event.domain,
        );
        const deal = (await bitrix.deal.get(event.dealId)).result;
        if (!deal?.ID) {
            throw new Error(
                `Поток оплаты счёта: сделка ${event.dealId} не найдена на портале ${event.domain}`,
            );
        }
        const companyId = positiveOrNull(deal.COMPANY_ID);
        const responsibleId = positiveOrNull(deal.ASSIGNED_BY_ID) ?? 1;
        const isPaid = event.status === SALES_INVOICE_PAYMENT_STATUS.paid;
        const buffer = new SalesBatchGroupBuffer(bitrix, { strict: true });

        this.queueDeal(bitrix, portal, event, deal, buffer);
        if (companyId) {
            this.queueCompany(bitrix, portal, event, companyId, buffer);
        }
        if (isPaid) {
            await new KpiListFlowService(bitrix, portal).flowDedup(
                buildInvoicePaymentKpi(event, {
                    responsibleId,
                    companyId,
                    crmDateTime: new PBXDateTime(portal).nowCrmDateTime(),
                }),
                buffer,
            );
        }
        buffer.queue(() =>
            bitrix.batch.timeline.addTimelineComment(
                INVOICE_PAYMENT_CMD.timeline,
                {
                    ENTITY_ID: event.dealId,
                    ENTITY_TYPE: 'deal',
                    COMMENT: buildInvoicePaymentComment(event),
                    AUTHOR_ID: String(responsibleId),
                },
            ),
        );

        await buffer.endGroup();
        try {
            await buffer.flush();
        } catch (error) {
            throw new EventDocumentWriteError(error);
        }
        await this.notify(bitrix, event, responsibleId);
    }

    private queueDeal(
        bitrix: BitrixService,
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        deal: IBXDeal,
        buffer: SalesBatchGroupBuffer,
    ): void {
        const fields = {
            ...buildInvoicePaymentFields(event, portal, 'deal'),
            ...this.stageFields(portal, event, deal),
        };
        if (!Object.keys(fields).length) return;
        buffer.queue(() =>
            bitrix.batch.deal.update(
                INVOICE_PAYMENT_CMD.deal,
                event.dealId,
                fields,
            ),
        );
    }

    private queueCompany(
        bitrix: BitrixService,
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        companyId: number,
        buffer: SalesBatchGroupBuffer,
    ): void {
        const fields = buildInvoicePaymentFields(event, portal, 'company');
        if (!Object.keys(fields).length) return;
        buffer.queue(() =>
            bitrix.batch.company.update(
                INVOICE_PAYMENT_CMD.company,
                companyId,
                fields,
            ),
        );
    }

    /** Стадия «Оплачен»; только по оплате и только вперёд. */
    private stageFields(
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        deal: IBXDeal,
    ): Record<string, string> {
        if (event.status !== SALES_INVOICE_PAYMENT_STATUS.paid) return {};
        const category = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (
            !category ||
            String(deal.CATEGORY_ID) !== String(category.bitrixId)
        ) {
            this.logger.warn(
                `[invoice-payment] ${event.domain}: сделка ${event.dealId} не в воронке «ОП Основная» — стадия не меняется`,
            );
            return {};
        }
        const targetCode = resolvePaymentStageMove(
            findSalesBaseStage(category.stages, deal.STAGE_ID)?.code ?? null,
        );
        if (!targetCode) return {};
        const target = category.stages.find(stage => stage.code === targetCode);
        if (!target) {
            this.logger.warn(
                `[invoice-payment] ${event.domain}: стадия ${targetCode} не установлена в воронке «ОП Основная» — сделка не передвинута`,
            );
            return {};
        }
        return { STAGE_ID: composeStageId(category.bitrixId, target.bitrixId) };
    }

    /**
     * Личное сообщение ответственному от владельца вебхука. Сбой не валит
     * событие: отметка в сделке уже стоит.
     */
    private async notify(
        bitrix: BitrixService,
        event: SalesInvoicePaymentJobData,
        responsibleId: number,
    ): Promise<void> {
        try {
            await bitrix.message.add({
                DIALOG_ID: String(responsibleId),
                MESSAGE: buildInvoicePaymentMessage(event),
            });
        } catch (error) {
            this.logger.warn(
                `[invoice-payment] ${event.domain}: сообщение сотруднику ${responsibleId} не доставлено: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}
