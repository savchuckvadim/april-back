import { ApiProperty } from '@nestjs/swagger';
import {
    MARKETPLACE_WIDGET_CODES,
    MarketplaceProduct,
} from '@lib/marketplace-core';
import {
    WIDGET_PLACE_SECTION_CODES,
    type WidgetPlaceSection,
} from '@lib/vendor-settings';
import {
    WIDGET_VALUE_SOURCES,
    type WidgetCatalogView,
    type WidgetPlaceSectionView,
    type WidgetPlaceView,
    type WidgetValueSource,
    type WidgetValueView,
    type WidgetView,
} from '../services/widget.types';

const SOURCE_DESCRIPTION =
    'Откуда действующее значение: admin — задано в админке, env — переменная окружения сервера, default — умолчание из кода.';

/** Строковое поле виджета: действующее значение и умолчание. */
export class WidgetTextValueDto implements WidgetValueView<string> {
    @ApiProperty({
        description: 'Значение, которое действует сейчас.',
        type: String,
        example: 'ОП Звонки',
    })
    value: string;

    @ApiProperty({
        description:
            'Значение, которое станет действовать, если убрать значение из админки.',
        type: String,
        example: 'ОП Звонки',
    })
    defaultValue: string;

    @ApiProperty({
        description: SOURCE_DESCRIPTION,
        enum: WIDGET_VALUE_SOURCES,
        example: 'default',
    })
    source: WidgetValueSource;

    constructor(view: WidgetValueView<string>) {
        this.value = view.value;
        this.defaultValue = view.defaultValue;
        this.source = view.source;
    }
}

/** Места встройки виджета: действующие и по умолчанию. */
export class WidgetPlacesValueDto implements WidgetValueView<string[]> {
    @ApiProperty({
        description: 'Коды мест, которые действуют сейчас.',
        type: [String],
        example: ['CRM_DEAL_DETAIL_TAB', 'LEFT_MENU'],
    })
    value: string[];

    @ApiProperty({
        description:
            'Коды мест, которые станут действовать, если убрать значение из админки.',
        type: [String],
        example: ['CRM_DEAL_DETAIL_TAB'],
    })
    defaultValue: string[];

    @ApiProperty({
        description: SOURCE_DESCRIPTION,
        enum: WIDGET_VALUE_SOURCES,
        example: 'admin',
    })
    source: WidgetValueSource;

    constructor(view: WidgetValueView<string[]>) {
        this.value = view.value;
        this.defaultValue = view.defaultValue;
        this.source = view.source;
    }
}

/**
 * Виджет приложения April: название, адрес фронта и места встройки.
 * `updatedAt` в DTO — ISO-строка, поэтому зеркалится всё, кроме него.
 */
export class AdminWidgetDto implements Omit<WidgetView, 'updatedAt'> {
    @ApiProperty({
        description: 'Код виджета — постоянный, задан в коде.',
        enum: MARKETPLACE_WIDGET_CODES,
        example: 'event-sales',
    })
    code: WidgetView['code'];

    @ApiProperty({
        description:
            'Часть приложения, которой принадлежит виджет: отдел продаж или отдел сервиса.',
        enum: MarketplaceProduct,
        example: MarketplaceProduct.SALES,
    })
    product: MarketplaceProduct;

    @ApiProperty({
        description: 'Что это за виджет — коротко, для карточки.',
        type: String,
        nullable: true,
        example: 'Виджет звонков и событий',
    })
    description: string | null;

    @ApiProperty({
        description:
            'Название в Битрикс24. На портале меняется только после «Переустановить виджеты».',
        type: WidgetTextValueDto,
    })
    title: WidgetTextValueDto;

    @ApiProperty({
        description:
            'Адрес страницы виджета. На портале меняется после «Обновить виджеты»: Битрикс24 открывает адрес, с которым виджет поставили.',
        type: WidgetTextValueDto,
    })
    frontUrl: WidgetTextValueDto;

    @ApiProperty({
        description:
            'Места встройки в Битрикс24. На портале меняются после «Обновить виджеты».',
        type: WidgetPlacesValueDto,
    })
    places: WidgetPlacesValueDto;

    @ApiProperty({
        description:
            'Рекомендуемые места: места этого виджета по умолчанию и места, стоящие у любого виджета, без повторов.',
        type: [String],
        example: ['CRM_DEAL_DETAIL_TAB', 'LEFT_MENU'],
    })
    recommendedPlaces: string[];

    @ApiProperty({
        description:
            'Последняя правка любого из полей в админке (ISO); null — в админке ничего не задано.',
        type: String,
        nullable: true,
        example: '2026-12-25T12:00:00.000Z',
    })
    updatedAt: string | null;

    @ApiProperty({
        description:
            'Кто правил последним — логин администратора; null — неизвестно.',
        type: String,
        nullable: true,
        example: 'vadim',
    })
    updatedBy: string | null;

    constructor(view: WidgetView) {
        this.code = view.code;
        this.product = view.product;
        this.description = view.description;
        this.title = new WidgetTextValueDto(view.title);
        this.frontUrl = new WidgetTextValueDto(view.frontUrl);
        this.places = new WidgetPlacesValueDto(view.places);
        this.recommendedPlaces = view.recommendedPlaces;
        this.updatedAt = view.updatedAt ? view.updatedAt.toISOString() : null;
        this.updatedBy = view.updatedBy;
    }
}

/** Раздел справочника мест встройки. */
export class WidgetPlaceSectionDto implements WidgetPlaceSectionView {
    @ApiProperty({
        description: 'Код раздела, по нему места собираются в группы.',
        enum: WIDGET_PLACE_SECTION_CODES,
        example: 'crm-card',
    })
    code: WidgetPlaceSection;

    @ApiProperty({
        description: 'Заголовок раздела по-русски.',
        type: String,
        example: 'Карточки CRM',
    })
    title: string;

    constructor(view: WidgetPlaceSectionView) {
        this.code = view.code;
        this.title = view.title;
    }
}

/** Место встройки Битрикс24 из справочника. */
export class WidgetPlaceDto implements WidgetPlaceView {
    @ApiProperty({
        description: 'Код места в Битрикс24.',
        type: String,
        example: 'CRM_DEAL_DETAIL_TAB',
    })
    code: string;

    @ApiProperty({
        description: 'Название места по-русски.',
        type: String,
        example: 'Вкладка в карточке сделки',
    })
    name: string;

    @ApiProperty({
        description: 'Раздел справочника, в котором показать место.',
        enum: WIDGET_PLACE_SECTION_CODES,
        example: 'crm-card',
    })
    section: WidgetPlaceSection;

    @ApiProperty({
        description:
            'Право Битрикс24, которое нужно месту, но которого у приложения April нет: виджет туда не встанет. null — все права есть.',
        type: String,
        nullable: true,
        example: 'sonet_group',
    })
    missingScope: string | null;

    constructor(view: WidgetPlaceView) {
        this.code = view.code;
        this.name = view.name;
        this.section = view.section;
        this.missingScope = view.missingScope;
    }
}

/** Виджеты приложения и справочник мест для страницы админки. */
export class WidgetCatalogAdminDto {
    @ApiProperty({
        description: 'Все виджеты приложения в порядке каталога.',
        type: [AdminWidgetDto],
    })
    widgets: AdminWidgetDto[];

    @ApiProperty({
        description: 'Разделы справочника мест в порядке показа.',
        type: [WidgetPlaceSectionDto],
    })
    placeSections: WidgetPlaceSectionDto[];

    @ApiProperty({
        description: 'Справочник известных мест встройки Битрикс24.',
        type: [WidgetPlaceDto],
    })
    places: WidgetPlaceDto[];

    constructor(view: WidgetCatalogView) {
        this.widgets = view.widgets.map(widget => new AdminWidgetDto(widget));
        this.placeSections = view.placeSections.map(
            section => new WidgetPlaceSectionDto(section),
        );
        this.places = view.places.map(place => new WidgetPlaceDto(place));
    }
}
