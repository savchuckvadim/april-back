import { Injectable, Logger } from '@nestjs/common';
import type {
    IPreparedDocument,
    IResultDocumentLink,
} from '@app/konstructor/offer-word/interface/document.interface';
import { getErrorReason } from '@app/konstructor/offer-word/lib/invoice-not-built.util';
import { BitrixDocumentSaveFlowService } from '@app/konstructor/offer-word/services/bitrix/bitrix-document-save-flow.service';
import {
    ITimeLineSendData,
    OfferBxTimelineService,
} from '@app/konstructor/offer-word/services/bitrix/offer-bx-timeline.service';

/** Куда сохранять счета. */
export interface InvoiceDealTarget {
    readonly domain: string;
    readonly companyId: number;
    readonly dealId: number;
    /** Автор: пользователь сессии. */
    readonly userId: number;
}

export interface InvoiceDealSaveResult {
    /** Счета записаны в сделку: Диск ответил (пусть с серверными ссылками). */
    readonly attached: boolean;
    /** Все файлы лежат на Диске Битрикса. */
    readonly savedToDeal: boolean;
    /** Ссылка в сделке для каждого счёта по порядку (серверная, если Диск не принял). */
    readonly links: string[];
    /** Ссылка на Диске для каждого счёта; null — файл остался на сервере. */
    readonly bitrixLinks: Array<string | null>;
    /** Id файла каждого счёта на Диске; null — файл не загрузился. */
    readonly diskFileIds: Array<number | null>;
    readonly warnings: string[];
}

/**
 * Диск Битрикса и комментарий в таймлайн для счетов, теми же сервисами, что
 * у КП. Диск не принял файл: в сделку уходит ссылка на наш сервер, причина
 * идёт предупреждением. Сбой комментария в таймлайн не отменяет запись.
 */
@Injectable()
export class InvoiceDealSaveService {
    private readonly logger = new Logger(InvoiceDealSaveService.name);

    constructor(
        private readonly saveFlow: BitrixDocumentSaveFlowService,
        private readonly timeline: OfferBxTimelineService,
    ) {}

    async save(
        target: InvoiceDealTarget,
        invoices: readonly IPreparedDocument[],
    ): Promise<InvoiceDealSaveResult> {
        const documents = invoices.map(
            (invoice): IPreparedDocument => ({
                absolutePath: invoice.absolutePath,
                link: invoice.link,
                name: invoice.name,
                type: 'invoice',
                ...(invoice.diskName ? { diskName: invoice.diskName } : {}),
            }),
        );
        const where = {
            domain: target.domain,
            companyId: String(target.companyId),
            userId: target.userId,
            dealId: String(target.dealId),
        };
        try {
            const result = await this.saveFlow.saveDocuments({
                ...where,
                documents,
                // как у PDF-КП: Диск не принял, в сделку идёт ссылка на сервер
                onlyBitrixSave: false,
            });
            const bitrixLinks = documents.map((document, index) => {
                const uploaded = result.documents[index];
                return uploaded && uploaded.link !== document.link
                    ? uploaded.link
                    : null;
            });
            const warnings: string[] = [];
            await this.comment(where, result.documents, warnings);
            const uploadedCount = bitrixLinks.filter(Boolean).length;
            if (uploadedCount < documents.length) {
                warnings.push(
                    `На Диск Битрикса загрузились ${uploadedCount} из ${documents.length} файлов: в сделку ушли ссылки на сервер`,
                );
            }
            return {
                attached: true,
                savedToDeal: uploadedCount === documents.length,
                links: documents.map(
                    (document, index) =>
                        result.documents[index]?.link ?? document.link,
                ),
                bitrixLinks,
                diskFileIds: documents.map(
                    (_document, index) => result.diskFileIds?.[index] ?? null,
                ),
                warnings,
            };
        } catch (error) {
            const reason = getErrorReason(error);
            this.logger.warn(
                `${target.domain}: счета не записаны в сделку ${target.dealId}: ${reason}`,
            );
            return {
                attached: false,
                savedToDeal: false,
                links: documents.map(document => document.link),
                bitrixLinks: documents.map(() => null),
                diskFileIds: documents.map(() => null),
                warnings: [`Не удалось прикрепить файл к сделке: ${reason}`],
            };
        }
    }

    private async comment(
        where: Omit<ITimeLineSendData, 'documents'>,
        documents: IResultDocumentLink[],
        warnings: string[],
    ): Promise<void> {
        try {
            await this.timeline.sendDocumentToBitrix({ ...where, documents });
        } catch (error) {
            this.logger.warn(
                `${where.domain}: комментарий о счёте не записан в сделку ${where.dealId}: ${getErrorReason(error)}`,
            );
            warnings.push(
                `Комментарий в таймлайн сделки не записан: ${getErrorReason(error)}`,
            );
        }
    }
}
