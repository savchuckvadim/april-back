import { IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PRESENTATION_SURVEY_CODES } from '../../../../shared/presentation-survey';
import { BaseDealSurveyField } from './base-deal-update.types';

/**
 * Поля анкеты презентации, попавшие в обновление сделки: ключ UF и
 * название поля на портале (для записи в ленту). Неустановленное на портале
 * поле пропускается.
 */
export const baseDealSurveyFields = (
    portal: PortalModel,
    fields: Partial<IBXDeal>,
): BaseDealSurveyField[] =>
    PRESENTATION_SURVEY_CODES.flatMap(code => {
        const field = portal.getEntityFieldByCode('deal', code);
        if (!field) return [];
        const key = portal.getFieldBitrixId(field);
        if (!(key in fields)) return [];
        return [{ key, title: field.title || field.name || code }];
    });
