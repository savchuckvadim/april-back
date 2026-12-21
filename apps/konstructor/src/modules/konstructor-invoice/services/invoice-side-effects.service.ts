import { Injectable, Logger } from '@nestjs/common';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { toTimelineCommentDirect } from '@lib/bitrix/consts/timeline.consts';
import { PBXService } from '@lib/pbx';
import { describeIssuedInvoice } from '../lib/describe-issued-invoice';
import { IssuedInvoice } from '../type/konstructor-invoice.type';

/** Что произошло со счётом: от этого зависит текст комментария в сделке. */
export type InvoiceActionKind = 'cancelled' | 'restored' | 'removed';

const ACTION_TEXT: Record<InvoiceActionKind, string> = {
    cancelled: 'аннулирован',
    restored: 'возвращён в работу',
    removed: 'удалён',
};

/**
 * Побочные действия аннулирования, возврата и удаления счёта: комментарий в
 * таймлайн сделки и удаление файла на Диске Битрикса. Любой сбой превращается
 * в предупреждение в лог: действие над журналом уже выполнено и от Битрикса
 * не зависит.
 */
@Injectable()
export class InvoiceSideEffectsService {
    private readonly logger = new Logger(InvoiceSideEffectsService.name);

    constructor(private readonly pbx: PBXService) {}

    /** «Счёт № … аннулирован / возвращён в работу / удалён» в таймлайн сделки. */
    async commentOnDeal(
        invoice: IssuedInvoice,
        action: InvoiceActionKind,
        userId: number | null,
        /** Дополнительная строка комментария (например, про живую ссылку на оплату). */
        note?: string,
    ): Promise<void> {
        try {
            const { bitrix } = await this.pbx.init(invoice.domain);
            await bitrix.timeline.addTimelineComment({
                ENTITY_ID: invoice.dealId,
                ENTITY_TYPE: BitrixEntityType.DEAL,
                COMMENT: toTimelineCommentDirect([
                    `Счёт ${describeIssuedInvoice(invoice)} ${ACTION_TEXT[action]}.`,
                    userId ? `Сделал сотрудник № ${userId}.` : '',
                    note ?? '',
                ]),
                ...(userId ? { AUTHOR_ID: String(userId) } : {}),
            });
        } catch (error) {
            this.logger.warn(
                `${invoice.domain}: комментарий «счёт № ${invoice.number} ${ACTION_TEXT[action]}» в сделку ${invoice.dealId} не записан: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    /**
     * Файл счёта на Диске помечается удалённым (`disk.file.markdeleted`).
     * Id файла неизвестен — удалять нечего.
     */
    async deleteDiskFile(invoice: IssuedInvoice): Promise<void> {
        if (!invoice.diskFileId) {
            return;
        }
        try {
            const { bitrix } = await this.pbx.init(invoice.domain);
            await bitrix.disk.file.markdeleted({ id: invoice.diskFileId });
        } catch (error) {
            this.logger.warn(
                `${invoice.domain}: файл счёта № ${invoice.number} (Диск ${invoice.diskFileId}) не удалён с Диска: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}
