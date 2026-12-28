import { Logger } from '@nestjs/common';
import { bitrixErrorText, BitrixService } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    acceptsOnlyDeals,
    baseDealLinkFieldId,
} from '../lib/service-deal-link';

const logger = new Logger('ReadDealOnlyLink');

/**
 * Принимает ли поле связи с продажей только сделки: читаем настройку самого
 * портала, поле могли установить с любым набором привязок.
 *
 * Поля нет или Битрикс не ответил — false: значение пойдёт с префиксом, как у
 * поля, где разрешены несколько видов карточек. Передача из-за связи не
 * останавливается.
 */
export const readDealOnlyLink = async (
    bitrix: BitrixService,
    portalModel: PortalModel,
): Promise<boolean> => {
    const fieldId = baseDealLinkFieldId(portalModel);
    if (!fieldId) return false;
    try {
        const response = await bitrix.deal.getFieldsList({
            FIELD_NAME: fieldId,
        });
        return acceptsOnlyDeals(
            response?.result?.find(field => field.FIELD_NAME === fieldId),
        );
    } catch (error) {
        logger.warn(
            `Настройка поля ${fieldId} не прочитана: ${bitrixErrorText(error)}`,
        );
        return false;
    }
};
