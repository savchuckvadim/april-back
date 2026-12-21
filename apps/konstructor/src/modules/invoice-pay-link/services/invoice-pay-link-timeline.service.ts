import { Injectable, Logger } from '@nestjs/common';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { toTimelineCommentDirect } from '@lib/bitrix/consts/timeline.consts';
import { PBXService } from '@lib/pbx';

/** Комментарий в таймлайн сделки о созданной ссылке на оплату. */
@Injectable()
export class InvoicePayLinkTimelineService {
    private readonly logger = new Logger(InvoicePayLinkTimelineService.name);

    constructor(private readonly pbx: PBXService) {}

    /**
     * «Создана ссылка на оплату счёта № X: url». Сбой не бросается: возвращается
     * false, вызывающий добавляет предупреждение в ответ.
     */
    async comment(params: {
        domain: string;
        dealId: number;
        invoiceNumber: string;
        payUrl: string;
        userId: number | null;
    }): Promise<boolean> {
        try {
            const { bitrix } = await this.pbx.init(params.domain);
            await bitrix.timeline.addTimelineComment({
                ENTITY_ID: params.dealId,
                ENTITY_TYPE: BitrixEntityType.DEAL,
                COMMENT: toTimelineCommentDirect([
                    `Создана ссылка на оплату счёта № ${params.invoiceNumber}: ${params.payUrl}`,
                    params.userId ? `Сделал сотрудник № ${params.userId}.` : '',
                ]),
                ...(params.userId ? { AUTHOR_ID: String(params.userId) } : {}),
            });
            return true;
        } catch (error) {
            this.logger.warn(
                `${params.domain}: комментарий о ссылке на оплату счёта № ${params.invoiceNumber} в сделку ${params.dealId} не записан: ${error instanceof Error ? error.message : String(error)}`,
            );
            return false;
        }
    }
}
