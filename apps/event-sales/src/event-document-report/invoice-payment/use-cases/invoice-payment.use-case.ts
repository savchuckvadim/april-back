import { Injectable, Logger } from '@nestjs/common';
import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
    SalesPaymentUnmatchedJobData,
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
import {
    buildInvoicePaymentFields,
    missingInvoicePaymentFields,
} from '../lib/invoice-payment-fields';
import { buildInvoicePaymentKpi } from '../lib/invoice-payment-kpi';
import { resolvePaymentStageMove } from '../lib/invoice-payment-stage';
import {
    buildInvoicePaymentComment,
    buildInvoicePaymentMessage,
    buildPaymentUnmatchedComment,
    buildPaymentUnmatchedMessage,
} from '../lib/invoice-payment-texts';

/** Решение по стадии и пояснение для журнала. */
interface StageDecision {
    readonly fields: Record<string, string>;
    readonly note: string;
}

/** Как событие называется в журнале обмена. */
const STATUS_LOG: Record<SalesInvoicePaymentJobData['status'], string> = {
    paid: 'счёт оплачен',
    partial: 'счёт оплачен частично',
    cancelled: 'оплата снята',
};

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
        // итог события — одним сообщением в журнал обмена (Telegram)
        const report: string[] = [];

        report.push(this.queueDeal(bitrix, portal, event, deal, buffer));
        if (companyId) {
            report.push(
                this.queueCompany(bitrix, portal, event, companyId, buffer),
            );
        } else {
            report.push('компании у сделки нет — поля компании не пишутся');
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
            report.push(
                '«ОП KPI» и «ОП История»: строка «Счет оплачен» (повтор не дублирует)',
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
            this.logger.error(
                `[invoice-payment] ${event.domain}: запись в Битрикс упала (сделка ${event.dealId}, счёт № ${event.invoiceNumber}) — часть команд могла пройти\n${report.join('\n')}`,
                { telegram: true, domain: event.domain, onec: true },
            );
            throw new EventDocumentWriteError(error);
        }
        report.push('комментарий в ленту сделки: записан');
        report.push(await this.notify(bitrix, event, responsibleId));
        this.logger.log(
            `[invoice-payment] ${event.domain}: «${STATUS_LOG[event.status]}» записано в сделку ${event.dealId} (счёт № ${event.invoiceNumber}, событие ${event.eventId})\n${report.join('\n')}`,
            { telegram: true, domain: event.domain, onec: true },
        );
    }

    private queueDeal(
        bitrix: BitrixService,
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        deal: IBXDeal,
        buffer: SalesBatchGroupBuffer,
    ): string {
        const stage = this.stageFields(portal, event, deal);
        const fields = {
            ...buildInvoicePaymentFields(event, portal, 'deal'),
            ...stage.fields,
        };
        const missing = missingInvoicePaymentFields(portal, 'deal');
        const notes = [
            `стадия: ${stage.note}`,
            `поля сделки: ${this.describeFields(fields, stage.fields)}${missing.length ? `; нет на портале: ${missing.join(', ')}` : ''}`,
        ];
        if (!Object.keys(fields).length) return notes.join('\n');
        buffer.queue(() =>
            bitrix.batch.deal.update(
                INVOICE_PAYMENT_CMD.deal,
                event.dealId,
                fields,
            ),
        );
        return notes.join('\n');
    }

    /** Что уходит в карточку: UF-поля и смена стадии. */
    private describeFields(
        fields: Record<string, string>,
        stageFields: Record<string, string> = {},
    ): string {
        const entries = Object.entries(fields).filter(
            ([key]) => !(key in stageFields),
        );
        return entries.length
            ? entries
                  .map(
                      ([key, value]) =>
                          `${key}=${value === '' ? 'пусто' : value}`,
                  )
                  .join(', ')
            : 'нечего писать';
    }

    private queueCompany(
        bitrix: BitrixService,
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        companyId: number,
        buffer: SalesBatchGroupBuffer,
    ): string {
        const fields = buildInvoicePaymentFields(event, portal, 'company');
        const missing = missingInvoicePaymentFields(portal, 'company');
        const note = `поля компании ${companyId}: ${this.describeFields(fields)}${missing.length ? `; нет на портале: ${missing.join(', ')}` : ''}`;
        if (!Object.keys(fields).length) return note;
        buffer.queue(() =>
            bitrix.batch.company.update(
                INVOICE_PAYMENT_CMD.company,
                companyId,
                fields,
            ),
        );
        return note;
    }

    /**
     * Стадия «Оплачен»; только по оплате и только вперёд. Пояснение — почему
     * сдвинули или нет: стадии берутся из модели портала, и только что
     * установленная стадия видна не сразу (модель кэшируется).
     */
    private stageFields(
        portal: PortalModel,
        event: SalesInvoicePaymentJobData,
        deal: IBXDeal,
    ): StageDecision {
        const keep = (note: string): StageDecision => ({ fields: {}, note });
        if (event.status !== SALES_INVOICE_PAYMENT_STATUS.paid) {
            return keep(
                `${event.status === SALES_INVOICE_PAYMENT_STATUS.partial ? 'частичная оплата' : 'снятие оплаты'} стадию не двигает (сейчас ${deal.STAGE_ID})`,
            );
        }
        const category = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!category) {
            return keep(
                'воронки «ОП Основная» нет в модели портала — не меняется',
            );
        }
        if (String(deal.CATEGORY_ID) !== String(category.bitrixId)) {
            return keep(
                `сделка в воронке ${deal.CATEGORY_ID}, «ОП Основная» — ${category.bitrixId}: не меняется`,
            );
        }
        const stageCodes = category.stages
            .map(stage => `${stage.code}=${stage.bitrixId}`)
            .join(', ');
        const current = findSalesBaseStage(category.stages, deal.STAGE_ID);
        if (!current) {
            return keep(
                `текущая ${deal.STAGE_ID} не найдена среди стадий модели портала — не меняется (в модели: ${stageCodes || 'пусто'})`,
            );
        }
        const targetCode = resolvePaymentStageMove(current.code);
        if (!targetCode) {
            return keep(
                `сделка уже на «${current.name ?? current.code}» (${current.code}) — назад не двигаем`,
            );
        }
        const target = category.stages.find(stage => stage.code === targetCode);
        if (!target) {
            return keep(
                `стадии ${targetCode} нет в модели портала — не передвинута (в модели: ${stageCodes || 'пусто'}). Если стадию только что установили, модель портала ещё старая`,
            );
        }
        return {
            fields: {
                STAGE_ID: composeStageId(category.bitrixId, target.bitrixId),
            },
            note: `«${current.name ?? current.code}» → «${target.name ?? target.code}» (${composeStageId(category.bitrixId, target.bitrixId)})`,
        };
    }

    /**
     * Спорная оплата: комментарий в ленту сделки и сообщение ответственному —
     * что пришло из 1С и какие версии счёта подходят. Поля, стадия и списки
     * не трогаются: оплату ещё не привязали.
     *
     * @throws EventDocumentWriteError сбой записи комментария
     */
    async notifyUnmatched(event: SalesPaymentUnmatchedJobData): Promise<void> {
        const { bitrix } = await this.pbx.init(event.domain);
        const deal = (await bitrix.deal.get(event.dealId)).result;
        if (!deal?.ID) {
            throw new Error(
                `Спорная оплата: сделка ${event.dealId} не найдена на портале ${event.domain}`,
            );
        }
        const responsibleId = positiveOrNull(deal.ASSIGNED_BY_ID) ?? 1;
        try {
            await bitrix.timeline.addTimelineComment({
                ENTITY_ID: event.dealId,
                ENTITY_TYPE: 'deal',
                COMMENT: buildPaymentUnmatchedComment(event),
                AUTHOR_ID: String(responsibleId),
            });
        } catch (error) {
            throw new EventDocumentWriteError(error);
        }
        let message = 'отправлено';
        try {
            await bitrix.message.add({
                DIALOG_ID: String(responsibleId),
                MESSAGE: buildPaymentUnmatchedMessage(event),
            });
        } catch (error) {
            message = `не доставлено (${error instanceof Error ? error.message : String(error)})`;
        }
        this.logger.log(
            `[invoice-payment] ${event.domain}: «спорная оплата» записана в сделку ${event.dealId} (операция ${event.operationId}, кандидатов ${event.candidates.length})` +
                `\nкомментарий в ленту: записан\nсообщение ответственному ${responsibleId}: ${message}`,
            { telegram: true, domain: event.domain, onec: true },
        );
    }

    /**
     * Личное сообщение ответственному от владельца вебхука. Сбой не валит
     * событие: отметка в сделке уже стоит.
     */
    private async notify(
        bitrix: BitrixService,
        event: SalesInvoicePaymentJobData,
        responsibleId: number,
    ): Promise<string> {
        try {
            await bitrix.message.add({
                DIALOG_ID: String(responsibleId),
                MESSAGE: buildInvoicePaymentMessage(event),
            });
            return `сообщение ответственному ${responsibleId}: отправлено`;
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[invoice-payment] ${event.domain}: сообщение сотруднику ${responsibleId} не доставлено: ${reason}`,
            );
            return `сообщение ответственному ${responsibleId}: не доставлено (${reason})`;
        }
    }
}
