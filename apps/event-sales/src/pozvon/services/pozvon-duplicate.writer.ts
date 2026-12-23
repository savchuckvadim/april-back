import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    composeStageId,
    getDuplicateCloseStageCode,
} from '../../event-report/services/deal/deal-target-stage.calculator';
import { PozvonDeal } from '../lib/pozvon-decision';
import { PozvonVerifiedWriter } from './pozvon-verified.writer';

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

    /**
     * Закрывает сделки одним пакетом с проверкой чтением. Возвращает те,
     * что действительно закрылись.
     */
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
        const result = await new PozvonVerifiedWriter(
            this.bitrix,
            this.domain,
        ).update(
            'deal',
            extraDeals.map(deal => ({
                id: deal.dealId,
                fields: { STAGE_ID: stageId },
            })),
            { verify: ['STAGE_ID'], label: 'дубли в «Дубль»' },
        );
        if (result.failed.length) {
            this.logger.warn(
                `[pozvon][дубли] ${this.domain}: лишние основные не закрыты — ${result.failed.join(', ')}`,
                { domain: this.domain },
            );
        }
        return result.ok;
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
