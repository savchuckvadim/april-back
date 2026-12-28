import type { IBXDeal } from '@lib/bitrix';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { INIT_DEAL_RPA_FIELD } from '../../init-deal/lib/init-deal-rpa-fields';

/** Поле сделки «ID комплекта в АРМ»: код тот же, что у поля заявки. */
export const ARM_COMPLECT_FIELD_CODE = INIT_DEAL_RPA_FIELD.armComplectId;

/** Поле сделки с рег. листом клиента; главное место рег. листа — компания. */
const ARM_CLIENT_FIELD_CODE = INIT_DEAL_RPA_FIELD.armClientId;

/** Тип множественного поля в портальной схеме pbx. */
const MULTIPLE_FIELD_TYPE = 'multiple';

/** Id комплектов без пустых и повторов, порядок ввода сохраняется. */
export const normalizeArmIds = (
    ids: readonly unknown[] | null | undefined,
): string[] => [
    ...new Set(
        (ids ?? [])
            .filter(id => typeof id === 'string' || typeof id === 'number')
            .map(id => String(id).trim())
            .filter(Boolean),
    ),
];

/** Id комплектов из значения поля сделки: список или одна строка. */
export const readArmIds = (value: unknown): string[] =>
    normalizeArmIds(Array.isArray(value) ? value : [value]);

export interface ArmDealValues {
    /** Имя поля сделки под id комплектов; поля на портале нет — null. */
    complectFieldId: string | null;
    /** Id комплектов: множественному полю списком, обычному строкой. */
    complect: Partial<IBXDeal>;
    /** Рег. лист в поле сделки. */
    client: Partial<IBXDeal>;
}

/** Что из окна передачи ложится в поля сделки; пустое не пишется. */
export const buildArmDealValues = (
    armIds: readonly string[],
    registrationList: string,
    portalModel: PortalModel,
): ArmDealValues => {
    const field = portalModel.getDealFieldByCode(ARM_COMPLECT_FIELD_CODE);
    const complectFieldId = field ? portalModel.getFieldBitrixId(field) : null;
    const clientFieldId = portalModel.getDealFieldBitrixIdByCode(
        ARM_CLIENT_FIELD_CODE,
    );
    return {
        complectFieldId,
        complect:
            complectFieldId && armIds.length
                ? {
                      [complectFieldId]:
                          field?.type === MULTIPLE_FIELD_TYPE
                              ? [...armIds]
                              : armIds.join(', '),
                  }
                : {},
        client:
            clientFieldId && registrationList
                ? { [clientFieldId]: registrationList }
                : {},
    };
};
