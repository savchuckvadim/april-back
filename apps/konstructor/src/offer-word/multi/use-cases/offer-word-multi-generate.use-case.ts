import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PBXService } from '@lib/pbx';
import { COMPLECT_VARIANT_STAGE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ComplectVariantLifecycleService } from '@app/konstructor/modules/complect-variant-lifecycle';
import { InnerDealService } from '@app/konstructor/modules/inner-deal/services/inner-deal.service';
import { OfferTemplateService } from '@app/konstructor/modules/offer-template/offer-template';
import { SALES_DOCUMENT_KIND } from '@lib/queue/constants/sales-document-event-job';
import type { SalesDocumentKind } from '@lib/queue/constants/sales-document-event-job';
import { SalesDocumentFlowService } from '@app/konstructor/modules/sales-document-flow/services/sales-document-flow.service';
import type { SalesDocumentSource } from '@app/konstructor/modules/sales-document-flow/lib/sales-document-source';
import {
    buildInvoicesIssuedEvent,
    KONSTRUCTOR_INVOICES_ISSUED,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    InvoiceNumberDecision,
    InvoiceNumberGuardService,
} from '@app/konstructor/modules/invoice-number-guard';
import { withInvoiceNumber } from '../../lib/with-invoice-number.util';
import type {
    IPreparedDocument,
    IResultDocumentLink,
} from '../../interface/document.interface';
import { planOfferRenders } from '../lib/variants/plan-offer-renders';
import { resolveDocumentVariants } from '../lib/variants/resolve-document-variants';
import { OfferBxTimelineService } from '../../services/bitrix/offer-bx-timeline.service';
import { BitrixDocumentSaveFlowService } from '../../services/bitrix/bitrix-document-save-flow.service';
import { OfferWordCoreGenerateService } from '../../services/offer-word-core/offer-word-core-generate.service';
import { OfferWordMultiBuildService } from '../services/offer-word-multi-build.service';
import { OfferWordMultiSupplyEnrichService } from '../services/offer-word-multi-supply-enrich.service';
import {
    describeOfferFailure,
    inOfferStep,
    OFFER_GENERATION_STEP,
} from '../../lib/offer-generation-failure.util';
import {
    OfferWordMultiGenerateDto,
    OfferWordMultiGenerateResultDto,
} from '../dto/offer-word-multi-generate.dto';

/** Параметры одного прогона генерации, которых нет в запросе. */
export interface OfferWordMultiGenerateOptions {
    /** Номер операции очереди; не задан у синхронного пути (withoutQueue). */
    readonly operationId?: string;
}

/**
 * Генерация КП v2: собрать документы участников, сохранить в Битрикс,
 * отписаться в таймлайн, почистить локальные файлы. Логика та же, что у
 * старого use-case, но старый не импортируется: две версии живут независимо,
 * чтобы старую можно было удалить, не задев новую.
 */
@Injectable()
export class OfferWordMultiGenerateUseCase {
    private readonly logger = new Logger(OfferWordMultiGenerateUseCase.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly buildService: OfferWordMultiBuildService,
        private readonly supplyEnrich: OfferWordMultiSupplyEnrichService,
        private readonly innerDealService: InnerDealService,
        private readonly timelineService: OfferBxTimelineService,
        private readonly bxDocumentSaveFlowService: BitrixDocumentSaveFlowService,
        private readonly offerWordCoreGenerate: OfferWordCoreGenerateService,
        private readonly offerTemplateService: OfferTemplateService,
        private readonly salesDocumentFlow: SalesDocumentFlowService,
        private readonly numberGuard: InvoiceNumberGuardService,
        // нет в админке (она берёт OfferWordModule ради ручек): там журнал не пишется
        @Optional() private readonly events?: EventEmitter2,
    ) {}

    /**
     * Событие «счета выданы» для журнала выданных счетов. Сохранение в
     * Битрикс сохраняет порядок документов: счета идут после КП, ссылка
     * счёта — на его файл в сделке. Сбой сборки события генерацию не трогает.
     */
    private emitInvoicesIssued(
        prepared: OfferWordMultiGenerateDto,
        invoices: IPreparedDocument[],
        savedInvoices: IResultDocumentLink[],
        savedInvoiceDiskIds: ReadonlyArray<number | null> = [],
    ): void {
        if (!this.events || !invoices.length) return;
        try {
            const event = buildInvoicesIssuedEvent(
                prepared,
                invoices.flatMap((invoice, index) =>
                    invoice.invoice
                        ? [
                              {
                                  meta: invoice.invoice,
                                  fileUrl:
                                      savedInvoices[index]?.link ??
                                      invoice.link,
                                  diskFileId:
                                      savedInvoiceDiskIds[index] ?? null,
                              },
                          ]
                        : [],
                ),
            );
            if (event) {
                this.events.emit(KONSTRUCTOR_INVOICES_ISSUED, event);
            } else {
                this.logger.warn(
                    `${prepared.domain}: счета сделки ${prepared.dealId} собраны, но событие «счета выданы» не создано: у ${invoices.length} счетов нет метки или номера`,
                );
            }
        } catch (error) {
            this.logger.warn(
                `${prepared.domain}: событие «счета выданы» не собрано, журнал счетов пропущен: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    /**
     * Печатаемые документы запроса для потока продаж: те же запросы на рендер,
     * по которым собрано КП. Сбой разбора состава событие не отменяет: оно
     * уйдёт без суммы и текста.
     */
    private salesSourcesOf(
        prepared: OfferWordMultiGenerateDto,
    ): SalesDocumentSource[] {
        try {
            return planOfferRenders(prepared, resolveDocumentVariants(prepared))
                .requests;
        } catch (error) {
            this.logger.warn(
                `${prepared.domain}: состав КП для потока продаж не разобран: ${error instanceof Error ? error.message : String(error)}`,
            );
            return [];
        }
    }

    /**
     * КП и счёт — в поток продаж (только по `salesFlow` из запроса). Вид
     * «счёт» добавляется, когда счета реально собраны и сохранены.
     */
    private async publishSalesFlow(
        dto: OfferWordMultiGenerateDto,
        prepared: OfferWordMultiGenerateDto,
        options: OfferWordMultiGenerateOptions,
        withInvoice: boolean,
    ): Promise<void> {
        if (dto.salesFlow !== true) return;
        const kinds: SalesDocumentKind[] = [SALES_DOCUMENT_KIND.offer];
        if (withInvoice) kinds.push(SALES_DOCUMENT_KIND.invoice);
        await this.salesDocumentFlow.publish({
            salesFlow: dto.salesFlow,
            eventId: options.operationId,
            domain: dto.domain,
            userId: dto.userId,
            companyId: dto.companyId,
            dealId: dto.dealId,
            kinds,
            presentation: dto.presentation,
            sources: this.salesSourcesOf(prepared),
        });
    }

    /**
     * Стадия `cvar_offer` участникам КП (README lifecycle, п.1): точка одна —
     * ручка генерации, она знает итоговый состав. Best-effort: сбой стадий не
     * ломает КП, он уже сохранён в Битрикс.
     */
    private async markVariantsOffer(
        domain: string,
        dto: OfferWordMultiGenerateDto,
    ): Promise<void> {
        const ids = (dto.variants ?? [])
            .map(variant => Number(variant.variantSmartId))
            .filter(id => Number.isFinite(id) && id > 0);
        if (!ids.length) return;
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const lifecycle = new ComplectVariantLifecycleService(
                bitrix,
                PortalModel,
            );
            await lifecycle.markStageForward(
                domain,
                ids,
                COMPLECT_VARIANT_STAGE.OFFER,
            );
        } catch (error) {
            this.logger.warn(
                `${domain}: стадия КП вариантам не проставлена: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    /**
     * Номер счёта до сборки: если он уже выдан счётом с другим составом,
     * сторож берёт следующий у нумератора. План счетов строится тем же
     * обходом, что сборка. Сбой плана номер не трогает.
     */
    private async decideInvoiceNumber(
        prepared: OfferWordMultiGenerateDto,
    ): Promise<InvoiceNumberDecision> {
        const base = prepared.invoice?.invoiceNumber ?? '';
        try {
            return await this.numberGuard.decide({
                domain: prepared.domain,
                dealId: prepared.dealId,
                providerId: Number(prepared.providerId),
                baseNumber: base,
                planned: await this.buildService.planInvoices(prepared),
            });
        } catch (error) {
            this.logger.warn(
                `${prepared.domain}: план счетов не построен, номер ${base} не сверен: ${error instanceof Error ? error.message : String(error)}`,
            );
            return {
                number: base,
                renumbered: false,
                previousNumber: null,
                warning: null,
            };
        }
    }

    /**
     * `options.operationId` — номер операции очереди: он же номер события в
     * потоке продаж, поэтому повторный прогон того же задания не запишет
     * документ дважды. Синхронный путь (withoutQueue) номера не имеет, событие
     * получает новый UUID.
     */
    async execute(
        dto: OfferWordMultiGenerateDto,
        options: OfferWordMultiGenerateOptions = {},
    ): Promise<OfferWordMultiGenerateResultDto> {
        const dealId = Number(dto.dealId);
        const domain = dto.domain;
        // как и в старом пути: документы живут только на Bitrix Disk
        const onlyBitrixSave = Boolean(dto.onlyBitrixSave) || true;

        try {
            // Подписи поставок для КП и счёта: верх запроса и каждый вариант
            const enriched = await inOfferStep(
                OFFER_GENERATION_STEP.build,
                () => this.supplyEnrich.enrich(dto),
            );
            // один номер — один состав: занятый номер меняется до сборки
            const numbering = await this.decideInvoiceNumber(enriched);
            const prepared = numbering.renumbered
                ? withInvoiceNumber(enriched, numbering.number)
                : enriched;
            const buildResult = await inOfferStep(
                OFFER_GENERATION_STEP.build,
                () => this.buildService.build(prepared),
            );
            // КП может быть несколько (по участнику) — в Битрикс уходят все
            const allDocuments = [
                ...buildResult.offers,
                ...buildResult.invoices,
            ];

            await this.saveTemplateInDeal(domain, dealId, dto.templateId);
            // участники получают стадию «КП» (только вперёд: договор обратно в КП не уходит)
            await this.markVariantsOffer(domain, dto);

            const saveResult = await inOfferStep(
                OFFER_GENERATION_STEP.upload,
                () =>
                    this.bxDocumentSaveFlowService.saveDocuments({
                        domain,
                        companyId: dto.companyId,
                        userId: dto.userId,
                        dealId: dealId.toString(),
                        documents: allDocuments,
                        onlyBitrixSave,
                    }),
            );

            await inOfferStep(OFFER_GENERATION_STEP.timeline, () =>
                this.timelineService.sendDocumentToBitrix({
                    domain,
                    companyId: dto.companyId,
                    userId: dto.userId,
                    documents: saveResult.documents,
                    dealId: dealId.toString(),
                }),
            );

            // документы уже в сделке: дальше сбой не отменяет генерацию
            return await inOfferStep(OFFER_GENERATION_STEP.finish, async () => {
                const savedOffers = saveResult.documents.filter(
                    document => document.type === 'offer',
                );
                const finalOffers = savedOffers.length
                    ? savedOffers
                    : buildResult.offers;
                const finalInvoices = saveResult.documents.filter(
                    document => document.type === 'invoice',
                );

                // документы в сделке и в таймлайне: сообщаем о них потоку продаж
                await this.publishSalesFlow(
                    dto,
                    prepared,
                    options,
                    finalInvoices.length > 0,
                );
                // счета в сделке: строки журнала выданных счетов
                this.emitInvoicesIssued(
                    prepared,
                    buildResult.invoices,
                    finalInvoices,
                    // id файлов счетов на Диске: в том же порядке, что счета
                    saveResult.documents.flatMap((document, index) =>
                        document.type === 'invoice'
                            ? [saveResult.diskFileIds?.[index] ?? null]
                            : [],
                    ),
                );

                if (onlyBitrixSave) {
                    await this.cleanupLocalFiles(
                        allDocuments.map(document => document.absolutePath),
                    );
                }

                await this.offerTemplateService.incrementTemplateCounter(
                    BigInt(dto.templateId),
                );

                return {
                    template: buildResult.template,
                    link: finalOffers[0],
                    links: finalOffers,
                    renderData: buildResult.renderData,
                    invoiceLinks: finalInvoices,
                    portalFolderId: saveResult.portalFolderId || 0,
                    warnings: numbering.warning
                        ? [...buildResult.warnings, numbering.warning]
                        : buildResult.warnings,
                    invoiceNumber: prepared.invoice?.invoiceNumber ?? null,
                };
            });
        } catch (error) {
            await this.reportFailure(error, dto, dealId);
            throw error;
        }
    }

    /**
     * Причина сбоя — комментарием в сделку. Сбой самого комментария
     * исходную ошибку не подменяет: наверх уходит то, что случилось с КП.
     */
    private async reportFailure(
        error: unknown,
        dto: OfferWordMultiGenerateDto,
        dealId: number,
    ): Promise<void> {
        try {
            await this.timelineService.sendErrorToBitrix({
                domain: dto.domain,
                companyId: dto.companyId,
                userId: dto.userId,
                dealId: dealId.toString(),
                reason: describeOfferFailure(error).comment,
            });
        } catch (sendError) {
            this.logger.warn(
                `${dto.domain}: комментарий о сбое КП не записан в сделку ${dealId}: ${sendError instanceof Error ? sendError.message : String(sendError)}`,
            );
        }
    }

    private async saveTemplateInDeal(
        domain: string,
        dealId: number,
        templateId: string,
    ): Promise<void> {
        try {
            await this.innerDealService.setOfferTemplateByDomainAndDealId(
                domain,
                dealId,
                BigInt(templateId),
            );
        } catch (error) {
            // шаблон в сделке — удобство, а не часть документа: генерацию не роняем
            console.error('Error in setOfferTemplateByDomainAndDealId:', error);
        }
    }

    private async cleanupLocalFiles(paths: string[]): Promise<void> {
        const uniquePaths = [...new Set(paths)];
        for (const filePath of uniquePaths) {
            await this.offerWordCoreGenerate.removeSavedDocx(filePath);
        }
    }
}
