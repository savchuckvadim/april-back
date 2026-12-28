import type {
    AppPartCode,
    AppWidgetCode,
} from '@lib/portal-lib/store/app-settings/lib/app-widgets.registry';
import type { BxPlace } from './widget-places.const';

/**
 * Каталог виджетов приложения «April» ПО УМОЛЧАНИЮ — значения из кода.
 *
 * Модель: ВИДЖЕТ (код, название, адрес фронта) × МЕСТА ВСТРОЙКИ (places[] —
 * где виджет показывается в Битриксе). Коды виджетов живут только в коде
 * (реестр `APP_WIDGETS` в portal-lib, метка в адресе обработчика), а
 * название, места и адрес фронта админ April меняет без выкладки — админка
 * → «Подключение» → «Виджеты приложения» (настройки вендора
 * `MARKETPLACE_WIDGET_TITLE_<КОД>`, `…_PLACES_<КОД>`, `…_URL_<КОД>`).
 * Действующий каталог (умолчание ← настройки) собирает
 * {@link WidgetCatalogService}.
 *
 * Здесь, в библиотеке, а не в apps/pbx: каталог нужен и библиотекам
 * (сводка подключения портала в админке), а библиотека не зависит от
 * приложения.
 */

/**
 * Продукты приложения = ЧАСТИ из реестра portal-lib (`APP_PARTS`):
 * значения enum обязаны совпадать с кодами частей — это проверяет
 * `satisfies` ниже.
 */
export enum MarketplaceProduct {
    SALES = 'sales',
    SERVICE = 'service',
}

const MARKETPLACE_PRODUCT_CODES = Object.values(
    MarketplaceProduct,
) satisfies AppPartCode[];
void MARKETPLACE_PRODUCT_CODES;

export interface WidgetCatalogItem {
    /** Продукт, которому принадлежит виджет. */
    product: MarketplaceProduct;
    /**
     * Код виджета — метка в адресе обработчика для ВСЕХ мест встройки
     * (widget-handler.util.ts). Только коды реестра `APP_WIDGETS` (portal-lib).
     */
    code: AppWidgetCode;
    /** Название вкладки/пункта в интерфейсе Битрикс24. */
    title: string;
    description?: string;
    /** Места встройки (может быть несколько). */
    places: readonly BxPlace[];
    /**
     * Полный URL фронта виджета: его и открывает Битрикс (POST; страница
     * фронта сама переводит его в GET на том же адресе).
     */
    frontUrl: string;
}

/** Места встройки виджетов звонков (продажи и сервис). */
const EVENT_PLACES = [
    'CRM_DEAL_DETAIL_TAB',
    'CRM_COMPANY_DETAIL_TAB',
    'CRM_DEAL_DETAIL_ACTIVITY',
    'CRM_COMPANY_DETAIL_ACTIVITY',
    'CRM_LEAD_DETAIL_ACTIVITY',
    'TASK_VIEW_TAB',
] as const satisfies readonly BxPlace[];

/** Места встройки конструктора КП (продажи и сервис). */
const KONSTRUCTOR_PLACES = [
    'CRM_DEAL_DETAIL_TAB',
    'CRM_COMPANY_DETAIL_TAB',
    'CRM_DEAL_DETAIL_ACTIVITY',
    'CRM_COMPANY_DETAIL_ACTIVITY',
] as const satisfies readonly BxPlace[];

/**
 * Умолчания — как настроено у владельца на 15.12.2026: все фронты на
 * next.april-app.ru, отчёты — пункт в левом меню.
 */
export const DEFAULT_WIDGET_CATALOG = [
    {
        product: MarketplaceProduct.SALES,
        code: 'event-sales',
        title: 'ОП Звонки',
        description: 'Виджет звонков и событий',
        places: EVENT_PLACES,
        frontUrl: 'https://next.april-app.ru/sales',
    },
    {
        product: MarketplaceProduct.SALES,
        code: 'konstructor',
        title: 'Гарант КП',
        description: 'Конструктор коммерческих предложений',
        places: KONSTRUCTOR_PLACES,
        frontUrl: 'https://next.april-app.ru/konstructor',
    },
    {
        product: MarketplaceProduct.SALES,
        code: 'report-sales',
        title: 'ОП KPI Отчёт',
        description: 'Отчёты отдела продаж',
        places: ['LEFT_MENU'],
        frontUrl: 'https://next.april-app.ru/kpi-sales/report',
    },
    {
        product: MarketplaceProduct.SERVICE,
        code: 'event-service',
        title: 'ОС Звонки',
        description: 'Виджет звонков сервисного направления',
        places: EVENT_PLACES,
        frontUrl: 'https://next.april-app.ru/service',
    },
    {
        product: MarketplaceProduct.SERVICE,
        code: 'konstructor-service',
        title: 'Гарант КП (сервис)',
        description: 'Конструктор КП сервисного направления',
        places: KONSTRUCTOR_PLACES,
        frontUrl: 'https://next.april-app.ru/konstructor',
    },
    {
        product: MarketplaceProduct.SERVICE,
        code: 'report-service',
        title: 'Отчёт ОС',
        description: 'Отчёты сервисного направления',
        places: ['LEFT_MENU'],
        frontUrl: 'https://next.april-app.ru/kpi-service/report',
    },
] as const satisfies readonly WidgetCatalogItem[];

/** Код виджета каталога — закрытое перечисление. */
export type MarketplaceWidgetCode =
    (typeof DEFAULT_WIDGET_CATALOG)[number]['code'];

/** Все коды виджетов каталога (для Swagger и проверок). */
export const MARKETPLACE_WIDGET_CODES: readonly MarketplaceWidgetCode[] =
    DEFAULT_WIDGET_CATALOG.map(item => item.code);

/** Type guard: известен ли код виджета каталогу. */
export function isKnownWidgetCode(code: string): code is MarketplaceWidgetCode {
    return DEFAULT_WIDGET_CATALOG.some(item => item.code === code);
}

/** Виджет каталога по умолчанию по коду. */
export function findDefaultWidget(code: string): WidgetCatalogItem | undefined {
    return DEFAULT_WIDGET_CATALOG.find(item => item.code === code);
}

/** Целевая привязка: пара «виджет × место встройки». */
export interface DesiredBinding {
    widget: WidgetCatalogItem;
    place: BxPlace;
}

/**
 * Целевые привязки для ВЫБРАННЫХ виджетов портала (настройка
 * `app_widgets`) по данному каталогу. Неизвестные коды игнорируются.
 */
export function desiredBindingsOf(
    catalog: readonly WidgetCatalogItem[],
    widgetCodes: readonly string[],
): DesiredBinding[] {
    const wanted = new Set(widgetCodes);
    return catalog
        .filter(widget => wanted.has(widget.code))
        .flatMap(widget => widget.places.map(place => ({ widget, place })));
}

/**
 * Код компонента привязки в marketplace_install_components
 * (`<место>:<код виджета>`) — один формат у синхронизации и у сводки.
 */
export function placementComponentCode(
    place: string,
    widgetCode: string,
): string {
    return `${place}:${widgetCode}`;
}

/** Обратно к {@link placementComponentCode}; null — код другого вида. */
export function parsePlacementComponentCode(
    componentCode: string,
): { place: string; widgetCode: string } | null {
    const [place, widgetCode, ...rest] = componentCode.split(':');
    return place && widgetCode && !rest.length ? { place, widgetCode } : null;
}
