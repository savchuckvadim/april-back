import type { IBXDeal } from '@lib/bitrix';
import { INIT_DEAL_RPA_FIELD } from '../../init-deal/lib/init-deal-rpa-fields';
import { toPositiveId } from '../../init-supply/lib/init-supply-contacts';
import type { HandoverContext } from './handover-context';

/** Поле «Менеджер ОП»: ответственный сделки продажи. */
const MANAGER_OP_FIELD_CODE = 'manager_op';

/**
 * Поля «Менеджер ОС» и «Менеджер ОП» сервисной сделки. По заявке RPA их
 * переносит робот: коды полей заявки и сделки совпадают. Поля на портале нет —
 * пропускается, ответственный у сделки стоит в любом случае.
 */
export const buildManagerDealValues = ({
    dto,
    portalModel,
    sourceDeal,
}: Pick<
    HandoverContext,
    'dto' | 'portalModel' | 'sourceDeal'
>): Partial<IBXDeal> => {
    const managers: [code: string, userId: number | null][] = [
        [INIT_DEAL_RPA_FIELD.managerOs, dto.managerOsId],
        [
            MANAGER_OP_FIELD_CODE,
            toPositiveId(sourceDeal.ASSIGNED_BY_ID) ?? dto.userId,
        ],
    ];
    const values: Partial<IBXDeal> = {};
    for (const [code, userId] of managers) {
        const fieldId = portalModel.getDealFieldBitrixIdByCode(code);
        if (fieldId && userId) values[fieldId] = String(userId);
    }
    return values;
};
