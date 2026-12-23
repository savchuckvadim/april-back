import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { getErrorDetails } from '@/shared';
import {
    composeStageId,
    getDuplicateCloseStageCode,
} from '../../event-report/services/deal/deal-target-stage.calculator';
import { PozvonDeal } from '../lib/pozvon-decision';

/**
 * Лишние открытые основные клиента — в «Дубль» (стадии нет на портале —
 * в «Не состоялась»).
 *
 * Механизм нарочно агрессивный: по клиенту должна остаться одна «ОП
 * Основная», поэтому дубли закрываются и при отправке, и при перезапуске —
 * так прозвон чистит и уже накопленные (решение владельца 23.12.2026).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonDuplicateWriter {
    private readonly logger = new Logger(PozvonDuplicateWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    /** Закрывает сделки; возвращает те, что действительно закрылись. */
    async close(extraDeals: readonly PozvonDeal[]): Promise<number[]> {
        if (!extraDeals.length) return [];
        const stageId = this.duplicateStageId();
        if (!stageId) {
            this.logger.warn(
                `[pozvon][дубли] ${this.domain}: ни «Дубль», ни «Не состоялась» не сопоставлены — ` +
                    'лишние основные оставлены как есть',
                { domain: this.domain },
            );
            return [];
        }
        const closed: number[] = [];
        for (const deal of extraDeals) {
            try {
                await this.bitrix.deal.update(deal.dealId, {
                    STAGE_ID: stageId,
                });
                closed.push(deal.dealId);
                this.logger.log(
                    `[pozvon][дубли] ${this.domain}: сделка ${deal.dealId} закрыта в ${stageId}`,
                    { domain: this.domain, dealId: deal.dealId },
                );
            } catch (error) {
                this.logger.warn(
                    `[pozvon][дубли] ${this.domain}: лишняя основная ${deal.dealId} не закрыта ` +
                        `(${getErrorDetails(error).message})`,
                    { domain: this.domain, dealId: deal.dealId },
                );
            }
        }
        return closed;
    }

    /**
     * Стадия закрытия дубля: «Дубль», иначе «Не состоялась».
     *
     * `getDuplicateCloseStageCode` отдаёт ГОЛЫЙ `bitrixId` стадии
     * («DUPLICATE»), а `crm.deal.update` ждёт полный адрес с воронкой
     * («C97:DUPLICATE»), — поэтому префикс добавляем здесь. У общей воронки
     * (0) префикса нет.
     */
    private duplicateStageId(): string | null {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!category) return null;
        const bitrixId = getDuplicateCloseStageCode(category, 'base');
        if (!bitrixId) return null;
        return String(category.bitrixId) === '0'
            ? bitrixId
            : composeStageId(category.bitrixId, bitrixId);
    }
}
