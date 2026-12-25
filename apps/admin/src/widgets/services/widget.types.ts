import type {
    MarketplaceProduct,
    WidgetCatalogItem,
} from '@lib/marketplace-core';
import type {
    VendorSettingSource,
    WidgetPlaceInfo,
    WidgetPlaceSection,
} from '@lib/vendor-settings';

/** Откуда действующее значение: админка, окружение сервера, код. */
export const WIDGET_VALUE_SOURCES = [
    'admin',
    'env',
    'default',
] as const satisfies readonly VendorSettingSource[];
export type WidgetValueSource = (typeof WIDGET_VALUE_SOURCES)[number];

export interface WidgetValueView<Value> {
    /** Действует сейчас. */
    value: Value;
    /** Станет действовать, если убрать значение из админки. */
    defaultValue: Value;
    source: WidgetValueSource;
}

/** Виджет глазами страницы «Виджеты приложения». */
export interface WidgetView {
    code: WidgetCatalogItem['code'];
    product: MarketplaceProduct;
    description: string | null;
    title: WidgetValueView<string>;
    frontUrl: WidgetValueView<string>;
    places: WidgetValueView<string[]>;
    /** Места по умолчанию и места, стоящие у любого виджета. */
    recommendedPlaces: string[];
    /** Последняя правка в админке любого из полей. */
    updatedAt: Date | null;
    updatedBy: string | null;
}

export interface WidgetPlaceView
    extends Pick<WidgetPlaceInfo, 'code' | 'name' | 'section'> {
    /** Право, которого у приложения April нет; null — всё есть. */
    missingScope: string | null;
}

export interface WidgetPlaceSectionView {
    code: WidgetPlaceSection;
    title: string;
}

/** Всё для страницы: виджеты и справочник мест. */
export interface WidgetCatalogView {
    widgets: WidgetView[];
    placeSections: readonly WidgetPlaceSectionView[];
    places: readonly WidgetPlaceView[];
}

/** Правка виджета: поля нет — не трогаем, null — вернуть по умолчанию. */
export interface WidgetPatch {
    title?: string | null;
    frontUrl?: string | null;
    places?: readonly string[] | null;
}
