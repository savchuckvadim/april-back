import type { WidgetField } from '@lib/marketplace-core';
import {
    isVendorSettingKey,
    type VendorSettingKey,
    widgetPlacesSettingKey,
    widgetTitleSettingKey,
    widgetUrlSettingKey,
} from '@lib/vendor-settings';

const KEY_OF_FIELD: Readonly<
    Record<WidgetField, (widgetCode: string) => string>
> = {
    title: widgetTitleSettingKey,
    places: widgetPlacesSettingKey,
    frontUrl: widgetUrlSettingKey,
};

/**
 * Ключ настройки вендора, где хранится поле виджета. Ключа нет в реестре —
 * ошибка программиста: виджет завели в коде без настроек.
 */
export function widgetSettingKey(
    field: WidgetField,
    widgetCode: string,
): VendorSettingKey {
    const key = KEY_OF_FIELD[field](widgetCode);
    if (!isVendorSettingKey(key)) {
        throw new Error(`Нет настройки ${key} в реестре`);
    }
    return key;
}
