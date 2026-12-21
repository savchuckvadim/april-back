import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
    SALES_DOCUMENT_KIND,
    type SalesDocumentKind,
} from '@lib/queue/constants/sales-document-event-job';
import {
    buildInvoicesIssuedEvent,
    KONSTRUCTOR_INVOICES_ISSUED,
    type InvoicesIssuedEvent,
    type InvoicesIssuedSource,
} from '@app/konstructor/modules/konstructor-invoice';
import type { SalesDocumentSource } from '@app/konstructor/modules/sales-document-flow/lib/sales-document-source';
import type { SalesDocumentPresentationInput } from '@app/konstructor/modules/sales-document-flow/lib/build-sales-document-event';
import { SalesDocumentFlowService } from '@app/konstructor/modules/sales-document-flow/services/sales-document-flow.service';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';

/** Ссылка счёта в сделке и id его файла на Диске: по порядку счетов. */
export interface IssuedInvoiceLinks {
    /** Ссылка на файл в сделке; нет — берётся ссылка на наш сервер. */
    readonly links: ReadonlyArray<string | null | undefined>;
    /** Id файла каждого счёта на Диске; null — файл не загрузился. */
    readonly diskFileIds?: ReadonlyArray<number | null | undefined>;
}

/** Что известно о документе для потока продаж. */
export interface SalesFlowPublishInput {
    /** Признак `salesFlow` из запроса: только `true` ставит событие. */
    readonly salesFlow?: boolean | null;
    /** Номер события; нет — новый UUID. */
    readonly eventId?: string;
    readonly domain: string;
    readonly userId: number | string | null | undefined;
    readonly companyId: number | string | null | undefined;
    readonly dealId: number | string | null | undefined;
    readonly presentation?: SalesDocumentPresentationInput | null;
    readonly sources: readonly SalesDocumentSource[];
}

/** Какие документы ушли в сделку. */
export interface SalesFlowKinds {
    readonly withOffer: boolean;
    readonly withInvoice: boolean;
}

/**
 * Общее для всех потоков, которые выдают счета: КП в Word, КП в PDF и ручка
 * «только счёт».
 *
 * - собирает событие журнала «счета выданы» из счетов и ссылок на их файлы;
 * - бросает это событие в процесс (потоки КП, журнал пишет слушатель);
 * - ставит документы в поток продаж event-sales.
 *
 * Ручка «только счёт» берёт `buildEvent` и пишет журнал сама, синхронно:
 * в ответе нужны id строк.
 */
@Injectable()
export class InvoiceIssuedPublisherService {
    private readonly logger = new Logger(InvoiceIssuedPublisherService.name);

    constructor(
        private readonly salesDocumentFlow: SalesDocumentFlowService,
        // нет в админке (она берёт модули КП ради ручек): там журнал не пишется
        @Optional() private readonly events?: EventEmitter2,
    ) {}

    /**
     * Событие «счета выданы». Счёт без метки или номера пропускается. Сбой
     * сборки или пустой результат дают null и предупреждение в лог: генерация
     * документа из-за журнала не падает.
     */
    buildEvent(
        source: InvoicesIssuedSource,
        invoices: readonly IPreparedDocument[],
        { links, diskFileIds = [] }: IssuedInvoiceLinks,
    ): InvoicesIssuedEvent | null {
        if (!invoices.length) return null;
        try {
            const event = buildInvoicesIssuedEvent(
                source,
                invoices.flatMap((invoice, index) =>
                    invoice.invoice
                        ? [
                              {
                                  meta: invoice.invoice,
                                  fileUrl: links[index] ?? invoice.link,
                                  diskFileId: diskFileIds[index] ?? null,
                              },
                          ]
                        : [],
                ),
            );
            if (!event) {
                this.logger.warn(
                    `${source.domain}: счета сделки ${source.dealId} собраны, но событие «счета выданы» не создано: у ${invoices.length} счетов нет метки или номера`,
                );
            }
            return event;
        } catch (error) {
            this.logger.warn(
                `${source.domain}: событие «счета выданы» не собрано, журнал счетов пропущен: ${error instanceof Error ? error.message : String(error)}`,
            );
            return null;
        }
    }

    /** Событие в процесс: журнал запишет слушатель. Без EventEmitter2 ничего не делает. */
    emitIssued(
        source: InvoicesIssuedSource,
        invoices: readonly IPreparedDocument[],
        links: IssuedInvoiceLinks,
    ): void {
        if (!this.events) return;
        const event = this.buildEvent(source, invoices, links);
        if (event) {
            this.events.emit(KONSTRUCTOR_INVOICES_ISSUED, event);
        }
    }

    /**
     * Документы в поток продаж: только по `salesFlow` из запроса. Виды
     * документов: КП, счёт или оба.
     */
    async publishSalesFlow(
        input: SalesFlowPublishInput,
        { withOffer, withInvoice }: SalesFlowKinds,
    ): Promise<void> {
        if (input.salesFlow !== true) return;
        const kinds: SalesDocumentKind[] = [];
        if (withOffer) kinds.push(SALES_DOCUMENT_KIND.offer);
        if (withInvoice) kinds.push(SALES_DOCUMENT_KIND.invoice);
        await this.salesDocumentFlow.publish({
            salesFlow: input.salesFlow,
            eventId: input.eventId,
            domain: input.domain,
            userId: input.userId,
            companyId: input.companyId,
            dealId: input.dealId,
            kinds,
            presentation: input.presentation,
            sources: input.sources,
        });
    }
}
