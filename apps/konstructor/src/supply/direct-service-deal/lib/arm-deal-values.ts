import type { IBXDeal } from '@lib/bitrix';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { INIT_DEAL_RPA_FIELD } from '../../init-deal/lib/init-deal-rpa-fields';
import type { HandoverContext } from './handover-context';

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

/** Id комплектов, уже записанные в сделку. */
export const dealArmIds = (deal: IBXDeal, portalModel: PortalModel): string[] =>
    readArmIds(
        deal[portalModel.getDealFieldBitrixIdByCode(ARM_COMPLECT_FIELD_CODE)],
    );

/**
 * Что из окна передачи ложится в поля сделки. Пустое не пишется, кроме одного
 * случая: в исходной сделке id были, а менеджер убрал в окне все. Тогда поле
 * очищается, иначе старые id остались бы в обеих сделках.
 */
export const buildArmDealValues = ({
    armIds,
    portalModel,
    registrationList,
    sourceDeal,
}: Pick<
    HandoverContext,
    'armIds' | 'portalModel' | 'registrationList' | 'sourceDeal'
>): ArmDealValues => {
    const field = portalModel.getDealFieldByCode(ARM_COMPLECT_FIELD_CODE);
    const complectFieldId = field ? portalModel.getFieldBitrixId(field) : null;
    const isCleared =
        !armIds.length && dealArmIds(sourceDeal, portalModel).length > 0;
    const clientFieldId = portalModel.getDealFieldBitrixIdByCode(
        ARM_CLIENT_FIELD_CODE,
    );
    return {
        complectFieldId,
        complect:
            complectFieldId && (armIds.length || isCleared)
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
