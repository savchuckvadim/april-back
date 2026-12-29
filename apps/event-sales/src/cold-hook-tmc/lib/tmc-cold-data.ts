import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { bxFieldBool, bxFieldId, bxFieldText } from '@lib/shared/lib/utils';
import { clientTitleOrNull } from '../../shared/client-title';
import {
    COLD_CALL_FORCE_DEFAULT,
    EnumColdCallForce,
} from '../../cold-hook-v2/dto/cold.dto';
import { ColdCallMissingField } from '../../cold-hook-v2/lib/cold-call-intent';
import {
    IColdCallData,
    IResolvedColdCallData,
} from '../../cold-hook-v2/type/cold-hook-silence.interface';
import {
    TMC_COLD_FIELD_CODES,
    TmcColdEntity,
    TmcColdField,
    tmcColdFieldName,
} from './tmc-cold-fields';

type BxRow = Record<string, unknown>;

export type TmcColdDataResult =
    | { data: IResolvedColdCallData; missing: [] }
    | { data: null; missing: ColdCallMissingField[] };

const forceOf = (
    fromHook: EnumColdCallForce | undefined,
    fromCard: boolean | null | undefined,
): EnumColdCallForce => {
    if (fromHook) return fromHook;
    if (fromCard === null || fromCard === undefined) {
        return COLD_CALL_FORCE_DEFAULT;
    }
    return fromCard ? EnumColdCallForce.Y : EnumColdCallForce.N;
};

/**
 * Данные обзвона: адрес вебхука главнее карточки. Подстраховка присылает
 * только карточку, поэтому всё нужное должно лежать и в полях ТМЦ.
 *
 * Без ответственного или даты обзвон не ставится: назначать случайного
 * сотрудника нельзя.
 */
export const resolveTmcColdData = (input: {
    hook: IColdCallData;
    row: BxRow | null;
    entity: TmcColdEntity;
    portal: PortalModel;
}): TmcColdDataResult => {
    const { hook, row, entity, portal } = input;
    const card = (field: TmcColdField): unknown => {
        const name = tmcColdFieldName(portal, entity, field);
        return name && row ? row[name] : undefined;
    };

    const responsible =
        hook.responsible ?? bxFieldId(card('responsible'))?.toString();
    const created = hook.created ?? bxFieldId(card('created'))?.toString();
    const deadline =
        hook.deadline ??
        BitrixDateTime.fromBitrixField(
            bxFieldText(card('date')),
            portal.getTimezone(),
        )?.toCrmDateTime();

    if (!responsible || !deadline) {
        return {
            data: null,
            missing: [
                ...(responsible
                    ? []
                    : [
                          {
                              label: 'ответственный за звонок',
                              fieldCode: TMC_COLD_FIELD_CODES.responsible,
                              queryParam: 'responsible',
                          },
                      ]),
                ...(deadline
                    ? []
                    : [
                          {
                              label: 'дата звонка',
                              fieldCode: TMC_COLD_FIELD_CODES.date,
                              queryParam: 'deadline',
                          },
                      ]),
            ],
        };
    }

    // Заглушка вместо названия («Холодный обзвон») — берём название карточки.
    const rawName = hook.name ?? bxFieldText(card('name')) ?? '';
    const name =
        clientTitleOrNull(rawName) ?? clientTitleOrNull(row?.TITLE) ?? rawName;

    return {
        data: {
            ...hook,
            responsible,
            deadline,
            created: created ?? responsible,
            name,
            force: forceOf(hook.force, bxFieldBool(card('isForce'))),
            busyMode: null,
        },
        missing: [],
    };
};
