/**
 * Места встройки живут в @lib/vendor-settings (листовая библиотека без
 * зависимостей от marketplace-core): их читают и подсказки настроек, и
 * каталог виджетов. Здесь — реэкспорт для импортов внутри marketplace-core.
 */
export {
    KNOWN_WIDGET_PLACES,
    widgetPlaceName,
    type BxPlace,
    type KnownWidgetPlaceCode,
} from '@lib/vendor-settings';
