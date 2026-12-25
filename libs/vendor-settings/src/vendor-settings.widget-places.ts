import { CRM_WIDGET_PLACES } from './vendor-settings.widget-places.crm';
import { PORTAL_WIDGET_PLACES } from './vendor-settings.widget-places.portal';

/**
 * Места встройки Битрикс24 (placement), в которые приложение April ставит
 * свои виджеты. Чистые константы без зависимостей; живут в vendor-settings
 * (листовая библиотека), чтобы её подсказки не тянули marketplace-core.
 * Читают: каталог виджетов (marketplace-core), подсказки настроек вендора и
 * страница «Виджеты приложения» в админке. Сами места — в соседних файлах:
 * CRM (`…widget-places.crm`) и остальной портал (`…widget-places.portal`).
 *
 * Справочник Битрикса: https://apidocs.bitrix24.ru/api-reference/widgets/placements.html
 */

/** Разделы справочника мест — в порядке показа. */
export const WIDGET_PLACE_SECTIONS = [
    { code: 'crm-card', title: 'Карточки CRM' },
    { code: 'crm-list', title: 'Списки CRM' },
    { code: 'crm-other', title: 'CRM: прочее' },
    { code: 'tasks', title: 'Задачи' },
    { code: 'chats', title: 'Чаты' },
    { code: 'telephony', title: 'Телефония' },
    { code: 'profile', title: 'Сотрудники и календарь' },
    { code: 'groups', title: 'Группы и проекты' },
    { code: 'other', title: 'Прочее' },
] as const;

export type WidgetPlaceSection = (typeof WIDGET_PLACE_SECTIONS)[number]['code'];

/** Runtime-массив кодов разделов — для Swagger и проверок. */
export const WIDGET_PLACE_SECTION_CODES: readonly WidgetPlaceSection[] =
    WIDGET_PLACE_SECTIONS.map(section => section.code);

/** Право приложения, без которого Битрикс24 не даёт встроиться в место. */
export type WidgetPlaceScope =
    | 'crm'
    | 'task'
    | 'im'
    | 'telephony'
    | 'user'
    | 'calendar'
    | 'sonet_group'
    | 'contact_center';

/** Место встройки в справочнике. */
export interface WidgetPlaceInfo<Code extends string = string> {
    /** Код места в Битрикс24 — значение PLACEMENT. */
    code: Code;
    /** Русское название — для админки и подсказок. */
    name: string;
    section: WidgetPlaceSection;
    /** Право, нужное помимо `placement`; null — дополнительных не нужно. */
    scope: WidgetPlaceScope | null;
}

/** Коды мест справочника — точное перечисление, выведенное из таблиц. */
export type KnownWidgetPlaceCode =
    | (typeof CRM_WIDGET_PLACES)[number]['code']
    | (typeof PORTAL_WIDGET_PLACES)[number]['code'];

/** Известные места встройки: сначала CRM, затем остальной портал. */
export const KNOWN_WIDGET_PLACES: readonly WidgetPlaceInfo<KnownWidgetPlaceCode>[] =
    [...CRM_WIDGET_PLACES, ...PORTAL_WIDGET_PLACES];

/**
 * Место встройки: известные — с автокомплитом; `string & {}` оставляет тип
 * открытым для любых других мест из справочника Битрикса (их можно задать
 * в админке без выкладки).
 */
export type BxPlace = KnownWidgetPlaceCode | (string & {});

/** Русское название места встройки; неизвестное место — сам код. */
export function widgetPlaceName(code: string): string {
    return KNOWN_WIDGET_PLACES.find(place => place.code === code)?.name ?? code;
}
