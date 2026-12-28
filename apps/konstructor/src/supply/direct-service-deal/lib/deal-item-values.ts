import type { IBXDeal } from '@lib/bitrix';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { EntityFormFieldDto } from '@app/konstructor/document-generate/dto/entity-form-field/entity-form-field.dto';
import {
    PbxDealEnum,
    type PbxDealDto,
} from '../../init-supply/dto/pbx-deal.dto';

/** Почта интернет-версии идёт и в поле комплекта, как в заявке RPA. */
const COMPLECT_EMAIL_CODE = 'service_email_complect';

/** Поля сделки, куда ложится одно поле экрана. */
const targetCodes = (code: PbxDealEnum): readonly string[] =>
    code === PbxDealEnum.garant_client_email
        ? [code, COMPLECT_EMAIL_CODE]
        : [code];

/** Текст или дата как есть, у списка id варианта на портале; пусто — null. */
const valueOf = (
    current: EntityFormFieldDto['current'] | undefined,
    code: string,
    portalModel: PortalModel,
): string | null => {
    if (!current) return null;
    if (typeof current === 'string') return current.trim() || null;
    const field = portalModel.getDealFieldByCode(code);
    const option = field && portalModel.getFieldItemByCode(field, current.code);
    return option ? String(option.bitrixId) : null;
};

/**
 * Поля сделки с экрана отчёта (даты договора и поставки, почта, ответственный
 * за справочник) → те же поля сервисной сделки.
 *
 * Конструктор пишет их и в исходную сделку, но запись могла не пройти: отчёт
 * уже с новой датой, а в сделке ещё старая. Состав полей тот же, что уходит в
 * заявку RPA. Пустое не пишется: останется значение исходной сделки.
 */
export const buildDealItemValues = (
    items: PbxDealDto | undefined,
    portalModel: PortalModel,
): Partial<IBXDeal> => {
    const values: Partial<IBXDeal> = {};
    for (const code of Object.values(PbxDealEnum)) {
        for (const target of targetCodes(code)) {
            const fieldId = portalModel.getDealFieldBitrixIdByCode(target);
            const value = valueOf(items?.[code]?.current, target, portalModel);
            if (fieldId && value) values[fieldId] = value;
        }
    }
    return values;
};
