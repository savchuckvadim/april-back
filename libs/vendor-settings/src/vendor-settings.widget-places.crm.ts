import type {
    WidgetPlaceInfo,
    WidgetPlaceSection,
} from './vendor-settings.widget-places';

/**
 * Места встройки Битрикс24 в CRM. Одно и то же место есть у разных типов
 * карточек (`CRM_DEAL_DETAIL_TAB`, `CRM_LEAD_DETAIL_TAB`), поэтому таблица
 * собирается как «шаблон × типы карточек»; какие типы поддерживает шаблон —
 * по документации Битрикса, наборы у шаблонов разные.
 *
 * Места смарт-процессов (`CRM_DYNAMIC_<номер>_…`) зависят от портала, поэтому
 * в справочник не входят — такой код админ вводит сам.
 */

/** Тип карточки в родительном падеже: «карточка сделки», «список сделок». */
interface CrmCardWords {
    one: string;
    many: string;
}

const CRM_CARDS = {
    LEAD: { one: 'лида', many: 'лидов' },
    DEAL: { one: 'сделки', many: 'сделок' },
    CONTACT: { one: 'контакта', many: 'контактов' },
    COMPANY: { one: 'компании', many: 'компаний' },
    QUOTE: { one: 'предложения', many: 'предложений' },
    SMART_INVOICE: { one: 'счёта', many: 'счетов' },
    ORDER: { one: 'заказа', many: 'заказов' },
    ACTIVITY: { one: 'дела', many: 'дел' },
} as const satisfies Record<string, CrmCardWords>;

type CrmCard = keyof typeof CRM_CARDS;

/** Лид, сделка, контакт, компания, предложение, счёт. */
const MAIN_CARDS = [
    'LEAD',
    'DEAL',
    'CONTACT',
    'COMPANY',
    'QUOTE',
    'SMART_INVOICE',
] as const satisfies readonly CrmCard[];

const MAIN_CARDS_AND_ORDER = [
    ...MAIN_CARDS,
    'ORDER',
] as const satisfies readonly CrmCard[];

/** Места одного шаблона: `CRM_<карточка>_<хвост>` для каждой карточки. */
function crmPlaces<Suffix extends string, Card extends CrmCard>(
    suffix: Suffix,
    cards: readonly Card[],
    section: WidgetPlaceSection,
    name: (words: CrmCardWords) => string,
): WidgetPlaceInfo<`CRM_${Card}_${Suffix}`>[] {
    return cards.map(card => ({
        code: `CRM_${card}_${suffix}` as const,
        name: name(CRM_CARDS[card]),
        section,
        scope: 'crm',
    }));
}

/** Места, которые в CRM одни на все карточки. */
const CRM_COMMON_PLACES = [
    {
        code: 'CRM_ANALYTICS_MENU',
        name: 'Пункт в меню CRM-аналитики',
        section: 'crm-other',
        scope: 'crm',
    },
    {
        code: 'CRM_ANALYTICS_TOOLBAR',
        name: 'Кнопка в CRM-аналитике',
        section: 'crm-other',
        scope: 'crm',
    },
    {
        code: 'CRM_FUNNELS_TOOLBAR',
        name: 'Кнопка в настройке воронок и туннелей продаж',
        section: 'crm-other',
        scope: 'crm',
    },
    {
        code: 'CRM_DETAIL_SEARCH',
        name: 'Поиск клиента в карточке CRM',
        section: 'crm-other',
        scope: 'crm',
    },
    {
        code: 'CRM_REQUISITE_AUTOCOMPLETE',
        name: 'Автозаполнение реквизитов',
        section: 'crm-other',
        scope: 'crm',
    },
    {
        code: 'CRM_BANK_DETAIL_AUTOCOMPLETE',
        name: 'Автозаполнение банковских реквизитов',
        section: 'crm-other',
        scope: 'crm',
    },
] as const satisfies readonly WidgetPlaceInfo[];

/** Все места CRM: карточки, списки, прочее. */
export const CRM_WIDGET_PLACES = [
    ...crmPlaces(
        'DETAIL_TAB',
        MAIN_CARDS_AND_ORDER,
        'crm-card',
        ({ one }) => `Вкладка в карточке ${one}`,
    ),
    ...crmPlaces(
        'DETAIL_ACTIVITY',
        MAIN_CARDS_AND_ORDER,
        'crm-card',
        ({ one }) => `Кнопка над таймлайном ${one}`,
    ),
    ...crmPlaces(
        'DETAIL_TOOLBAR',
        MAIN_CARDS,
        'crm-card',
        ({ one }) => `Пункт в верхнем меню карточки ${one}`,
    ),
    ...crmPlaces(
        'ACTIVITY_TIMELINE_MENU',
        ['LEAD', 'DEAL', 'QUOTE', 'SMART_INVOICE'],
        'crm-card',
        ({ one }) => `Пункт в меню дела в таймлайне ${one}`,
    ),
    ...crmPlaces(
        'DOCUMENTGENERATOR_BUTTON',
        MAIN_CARDS,
        'crm-card',
        ({ one }) => `Пункт в меню кнопки «Документ» в карточке ${one}`,
    ),
    ...crmPlaces(
        'LIST_MENU',
        [...MAIN_CARDS, 'ACTIVITY'],
        'crm-list',
        ({ many }) => `Пункт в меню строки в списке ${many}`,
    ),
    ...crmPlaces(
        'LIST_TOOLBAR',
        MAIN_CARDS_AND_ORDER,
        'crm-list',
        ({ many }) => `Кнопка над списком ${many}`,
    ),
    ...crmPlaces(
        'ROBOT_DESIGNER_TOOLBAR',
        ['LEAD', 'DEAL', 'SMART_INVOICE'],
        'crm-other',
        ({ many }) => `Кнопка в настройке роботов для ${many}`,
    ),
    ...CRM_COMMON_PLACES,
];
