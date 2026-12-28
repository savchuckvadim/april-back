import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventGoal,
    EnumOrkEventInitiative,
    EnumOrkEventType,
    EnumOrkFieldCode,
    EnumOrkResultStatus,
    EnumOrkWorkStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';

/** Поля-списки «ОРК История» и коды их вариантов. */
const ITEMS: Partial<Record<EnumOrkFieldCode, Record<string, string>>> = {
    [EnumOrkFieldCode.ork_event_type]: EnumOrkEventType,
    [EnumOrkFieldCode.ork_event_action]: EnumOrkEventAction,
    [EnumOrkFieldCode.event_communication]: EnumOrkEventCommunication,
    [EnumOrkFieldCode.ork_event_initiative]: EnumOrkEventInitiative,
    [EnumOrkFieldCode.ork_result_status]: EnumOrkResultStatus,
    [EnumOrkFieldCode.ork_event_goal]: EnumOrkEventGoal,
    [EnumOrkFieldCode.ork_work_status]: EnumOrkWorkStatus,
};

const FIELD_NAMES = Object.keys(
    EnumOrkFieldCode,
) as (keyof typeof EnumOrkFieldCode)[];

/** `PROPERTY_…` поля в поддельном списке: имя кода заглавными. */
export const orkProperty = (field: keyof typeof EnumOrkFieldCode): string =>
    `PROPERTY_${field.toUpperCase()}`;

/** Номер варианта: сотни — поле, единицы — порядок варианта в нём. */
export const orkItemId = (
    field: keyof typeof EnumOrkFieldCode,
    item: string,
): number => {
    const codes = Object.values(ITEMS[EnumOrkFieldCode[field]] ?? {});
    return FIELD_NAMES.indexOf(field) * 100 + codes.indexOf(item) + 1;
};

/** Поддельный список «ОРК История» со всеми полями и вариантами. */
export const orkHistoryList = (): IPBXList =>
    ({
        id: 1,
        bitrixId: 93,
        group: 'service',
        type: 'ork_history',
        bitrixfields: FIELD_NAMES.map(field => ({
            code: EnumOrkFieldCode[field],
            bitrixCamelId: orkProperty(field),
            items: Object.values(ITEMS[EnumOrkFieldCode[field]] ?? {}).map(
                code => ({ code, bitrixId: orkItemId(field, code) }),
            ),
        })),
    }) as unknown as IPBXList;

type OrkField = keyof typeof EnumOrkFieldCode;

/**
 * Строка списка, как её отдаёт Битрикс: значение свойства — `{ id: … }`.
 * В `items` — поля-списки и коды вариантов, в `values` — остальные поля.
 */
export const orkRow = (
    items: Partial<Record<OrkField, string>>,
    values: Partial<Record<OrkField, string>> = {},
): Record<string, unknown> => {
    const property = ([field, value]: [string, string]) => [
        orkProperty(field as OrkField),
        { 1: value },
    ];
    return Object.fromEntries([
        ...Object.entries(items).map(([field, item]) =>
            property([field, String(orkItemId(field as OrkField, item))]),
        ),
        ...Object.entries(values).map(property),
    ]) as Record<string, unknown>;
};
