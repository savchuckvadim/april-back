import {
    normalizeSmartFieldName,
    SmartItemFields,
} from '@lib/portal-lib/pbx/smart-item-fields';

/** Окончания имён полей акта: `UF_CRM_13_PERIOD_FROM` → `PERIOD_FROM`. */
const FIELD_ENDINGS = {
    from: 'PERIOD_FROM',
    to: 'PERIOD_TO',
    quantity: 'PRODUCT_COUNT',
} as const;

/** Ключи полей акта в `crm.item`: период и сколько месяцев он закрывает. */
export type ActSmartFields = Readonly<
    Record<keyof typeof FIELD_ENDINGS, string>
>;

/**
 * Находит поля акта среди полей смарта. Середина имени — номер смарта — на
 * каждом портале своя, поэтому сравниваем окончание.
 */
export const findActSmartFields = ({
    byNormalizedName,
}: SmartItemFields): ActSmartFields => {
    const keyOf = (ending: string): string => {
        const name = new RegExp(
            `^ufcrm\\d+${normalizeSmartFieldName(ending)}$`,
        );
        const found = Object.entries(byNormalizedName).find(([normalized]) =>
            name.test(normalized),
        );
        if (!found) throw new Error(`у актов на портале нет поля ${ending}`);
        return found[1].key;
    };
    return {
        from: keyOf(FIELD_ENDINGS.from),
        to: keyOf(FIELD_ENDINGS.to),
        quantity: keyOf(FIELD_ENDINGS.quantity),
    };
};
