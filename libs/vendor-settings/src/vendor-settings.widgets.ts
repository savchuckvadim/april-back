import { widgetPlaceName } from './vendor-settings.widget-places';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import { validateUrl } from './vendor-settings.validators';

/**
 * Виджеты приложения «April» в админке: название, места встройки и адрес
 * фронта каждого виджета — без выкладки. Коды виджетов живут только в коде
 * (portal-lib `APP_WIDGETS`); ключ настройки — `MARKETPLACE_WIDGET_<ЧТО>_<КОД>`
 * (код в верхнем регистре, дефисы → «_»). Пусто — значение из каталога
 * по умолчанию (marketplace-core `DEFAULT_WIDGET_CATALOG`). Каждый код
 * реестра обязан иметь все три ключа — это проверяет тест реестра.
 *
 * Имена адресов — те же, что у прежней env-подмены роутера apps/pbx:
 * env продолжает работать как запасной путь.
 */
export const WIDGET_URL_SETTING_KEYS = [
    'MARKETPLACE_WIDGET_URL_EVENT_SALES',
    'MARKETPLACE_WIDGET_URL_KONSTRUCTOR',
    'MARKETPLACE_WIDGET_URL_REPORT_SALES',
    'MARKETPLACE_WIDGET_URL_EVENT_SERVICE',
    'MARKETPLACE_WIDGET_URL_KONSTRUCTOR_SERVICE',
    'MARKETPLACE_WIDGET_URL_REPORT_SERVICE',
] as const;

export const WIDGET_TITLE_SETTING_KEYS = [
    'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
    'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR',
    'MARKETPLACE_WIDGET_TITLE_REPORT_SALES',
    'MARKETPLACE_WIDGET_TITLE_EVENT_SERVICE',
    'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR_SERVICE',
    'MARKETPLACE_WIDGET_TITLE_REPORT_SERVICE',
] as const;

export const WIDGET_PLACES_SETTING_KEYS = [
    'MARKETPLACE_WIDGET_PLACES_EVENT_SALES',
    'MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR',
    'MARKETPLACE_WIDGET_PLACES_REPORT_SALES',
    'MARKETPLACE_WIDGET_PLACES_EVENT_SERVICE',
    'MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR_SERVICE',
    'MARKETPLACE_WIDGET_PLACES_REPORT_SERVICE',
] as const;

export const WIDGET_SETTING_KEYS = [
    ...WIDGET_TITLE_SETTING_KEYS,
    ...WIDGET_PLACES_SETTING_KEYS,
    ...WIDGET_URL_SETTING_KEYS,
] as const;

const keySuffix = (widgetCode: string): string =>
    widgetCode.toUpperCase().replace(/-/g, '_');

/** Ключ адреса фронта виджета по его коду (`event-sales` → …_URL_EVENT_SALES). */
export function widgetUrlSettingKey(widgetCode: string): string {
    return `MARKETPLACE_WIDGET_URL_${keySuffix(widgetCode)}`;
}

/** Ключ названия виджета по его коду. */
export function widgetTitleSettingKey(widgetCode: string): string {
    return `MARKETPLACE_WIDGET_TITLE_${keySuffix(widgetCode)}`;
}

/** Ключ мест встройки виджета по его коду. */
export function widgetPlacesSettingKey(widgetCode: string): string {
    return `MARKETPLACE_WIDGET_PLACES_${keySuffix(widgetCode)}`;
}

/** Предел длины названия виджета. */
export const WIDGET_TITLE_MAX_LENGTH = 100;

/** Код места встройки Битрикс24: заглавные латинские, цифры, «_». */
export const WIDGET_PLACE_CODE_RE = /^[A-Z][A-Z0-9_]*$/;

/** Проверка названия: от 1 до 100 знаков. */
export const validateWidgetTitle = (value: string): string | null => {
    const title = value.trim();
    if (!title) return 'Название не может быть пустым';
    return title.length > WIDGET_TITLE_MAX_LENGTH
        ? `Название — не длиннее ${WIDGET_TITLE_MAX_LENGTH} знаков`
        : null;
};

/** Итог разбора списка мест встройки. */
export type WidgetPlacesParse =
    | { ok: true; places: string[] }
    | { ok: false; reason: string };

/**
 * Разбор значения настройки мест: коды через запятую, хотя бы один, без
 * повторов, каждый — код места Битрикса. Пустые элементы («A,,B») пропускаются.
 */
export function parseWidgetPlaces(value: string): WidgetPlacesParse {
    return parseWidgetPlaceList(value.split(','));
}

/** То же правило для уже готового списка кодов (страница виджетов админки). */
export function parseWidgetPlaceList(
    items: readonly string[],
): WidgetPlacesParse {
    const places = items.map(item => item.trim()).filter(Boolean);
    if (!places.length) {
        return {
            ok: false,
            reason: 'Укажите хотя бы одно место встройки, например CRM_DEAL_DETAIL_TAB',
        };
    }
    const bad = places.find(place => !WIDGET_PLACE_CODE_RE.test(place));
    if (bad) {
        return {
            ok: false,
            reason: `«${bad}» не похоже на код места встройки: нужны заглавные латинские буквы, цифры и «_», например CRM_DEAL_DETAIL_TAB`,
        };
    }
    const repeated = places.find(
        (place, index) => places.indexOf(place) !== index,
    );
    return repeated
        ? { ok: false, reason: `Место «${repeated}» указано дважды` }
        : { ok: true, places };
}

export const validateWidgetPlaces = (value: string): string | null => {
    const parsed = parseWidgetPlaces(value);
    return parsed.ok ? null : parsed.reason;
};

type UrlKey = (typeof WIDGET_URL_SETTING_KEYS)[number];
type TitleKey = (typeof WIDGET_TITLE_SETTING_KEYS)[number];
type PlacesKey = (typeof WIDGET_PLACES_SETTING_KEYS)[number];

/** Строка таблицы: ключи и умолчания одного виджета (как в каталоге). */
interface WidgetSettingRow {
    keys: { title: TitleKey; places: PlacesKey; url: UrlKey };
    /** Название по умолчанию — им же виджет назван в подписях админки. */
    title: string;
    places: string;
    url: string;
}

const EVENT_PLACES =
    'CRM_DEAL_DETAIL_TAB, CRM_COMPANY_DETAIL_TAB, CRM_DEAL_DETAIL_ACTIVITY, CRM_COMPANY_DETAIL_ACTIVITY, CRM_LEAD_DETAIL_ACTIVITY, TASK_VIEW_TAB';
const KONSTRUCTOR_PLACES =
    'CRM_DEAL_DETAIL_TAB, CRM_COMPANY_DETAIL_TAB, CRM_DEAL_DETAIL_ACTIVITY, CRM_COMPANY_DETAIL_ACTIVITY';

/**
 * Умолчания для подсказок админки — те же, что в каталоге
 * marketplace-core (совпадение проверяет тест каталога).
 */
const WIDGET_SETTING_ROWS: readonly WidgetSettingRow[] = [
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
            places: 'MARKETPLACE_WIDGET_PLACES_EVENT_SALES',
            url: 'MARKETPLACE_WIDGET_URL_EVENT_SALES',
        },
        title: 'ОП Звонки',
        places: EVENT_PLACES,
        url: 'https://next.april-app.ru/sales',
    },
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR',
            places: 'MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR',
            url: 'MARKETPLACE_WIDGET_URL_KONSTRUCTOR',
        },
        title: 'Гарант КП',
        places: KONSTRUCTOR_PLACES,
        url: 'https://next.april-app.ru/konstructor',
    },
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_REPORT_SALES',
            places: 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES',
            url: 'MARKETPLACE_WIDGET_URL_REPORT_SALES',
        },
        title: 'ОП KPI Отчёт',
        places: 'LEFT_MENU',
        url: 'https://next.april-app.ru/kpi-sales/report',
    },
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_EVENT_SERVICE',
            places: 'MARKETPLACE_WIDGET_PLACES_EVENT_SERVICE',
            url: 'MARKETPLACE_WIDGET_URL_EVENT_SERVICE',
        },
        title: 'ОС Звонки',
        places: EVENT_PLACES,
        url: 'https://next.april-app.ru/service',
    },
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR_SERVICE',
            places: 'MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR_SERVICE',
            url: 'MARKETPLACE_WIDGET_URL_KONSTRUCTOR_SERVICE',
        },
        title: 'Гарант КП (сервис)',
        places: KONSTRUCTOR_PLACES,
        url: 'https://next.april-app.ru/konstructor',
    },
    {
        keys: {
            title: 'MARKETPLACE_WIDGET_TITLE_REPORT_SERVICE',
            places: 'MARKETPLACE_WIDGET_PLACES_REPORT_SERVICE',
            url: 'MARKETPLACE_WIDGET_URL_REPORT_SERVICE',
        },
        title: 'Отчёт ОС',
        places: 'LEFT_MENU',
        url: 'https://next.april-app.ru/kpi-service/report',
    },
];

/**
 * Места для подсказки: только те, где виджеты стоят по умолчанию. Весь
 * справочник (десятки мест) админ видит списком на странице виджетов.
 */
const DEFAULT_PLACES_TEXT = [
    ...new Set(WIDGET_SETTING_ROWS.flatMap(row => row.places.split(', '))),
]
    .map(code => `${code} — ${widgetPlaceName(code).toLowerCase()}`)
    .join('; ');

const WIDGETS_PAGE_NOTE =
    'Удобнее менять на странице «Подключение» → «Виджеты приложения»: там всё о виджете в одной карточке, а места встройки выбираются из списка.';

const RENAME_NOTE =
    'Битрикс24 оставляет старое название у уже стоящей привязки, поэтому после смены названия откройте портал в админке → «Кабинет» → «Переустановить виджеты»; «Обновить виджеты» название не меняет.';

function widgetTitle(row: WidgetSettingRow): VendorSettingDefinition {
    return {
        key: row.keys.title,
        group: 'widgets',
        label: `Виджет «${row.title}»: название`,
        description: `Как виджет «${row.title}» называется в Битрикс24 на всех порталах: подпись вкладки в карточке или пункта меню. Пусто — «${row.title}».`,
        howTo: `${WIDGETS_PAGE_NOTE} Нужно короткое понятное менеджеру название, от 1 до ${WIDGET_TITLE_MAX_LENGTH} знаков. ${RENAME_NOTE}`,
        secret: false,
        example: row.title,
        validate: validateWidgetTitle,
    };
}

function widgetPlaces(row: WidgetSettingRow): VendorSettingDefinition {
    return {
        key: row.keys.places,
        group: 'widgets',
        label: `Виджет «${row.title}»: места встройки`,
        description: `Где в Битрикс24 показывается виджет «${row.title}»: коды мест встройки через запятую. Пусто — места по умолчанию: ${row.places}.`,
        howTo: `${WIDGETS_PAGE_NOTE} Здесь — коды мест через запятую, заглавными латинскими буквами, без повторов. Места, где виджеты стоят по умолчанию: ${DEFAULT_PLACES_TEXT}. Остальные коды — в справочнике мест встройки Битрикс24 (apidocs.bitrix24.ru, раздел «Виджеты»). После смены откройте портал в админке → вкладка «Кабинет» → «Обновить виджеты»: новые места привяжутся, убранные снимутся. Действует на каждом портале после этой кнопки. ${RENAME_NOTE}`,
        secret: false,
        example: row.places,
        validate: validateWidgetPlaces,
    };
}

function widgetUrl(row: WidgetSettingRow): VendorSettingDefinition {
    return {
        key: row.keys.url,
        group: 'widgets',
        label: `Виджет «${row.title}»: адрес фронта`,
        description: `Страница, которую Битрикс24 открывает во вкладке «${row.title}» на всех порталах. Пусто — адрес по умолчанию ${row.url}. Битрикс24 запоминает адрес при установке виджета, поэтому новый начинает действовать на портале после «Обновить виджеты».`,
        howTo: `${WIDGETS_PAGE_NOTE} Нужен полный адрес страницы виджета, которая работает внутри Битрикс24 (в iframe) и открывается без перехода на другой домен: виджет, который перенаправили на чужой домен, не получает данные от Битрикс24 и зависает на заставке. Перед заменой проверьте новый фронт на тестовом портале. После смены откройте каждый портал в админке → «Кабинет» → «Обновить виджеты».`,
        secret: false,
        example: row.url,
        validate: validateUrl,
    };
}

/** Настройки группы «Виджеты»: у каждого виджета название, места, адрес. */
export const WIDGET_SETTINGS: readonly VendorSettingDefinition[] =
    WIDGET_SETTING_ROWS.flatMap(row => [
        widgetTitle(row),
        widgetPlaces(row),
        widgetUrl(row),
    ]);
