/**
 * Места встройки Битрикс24 (placement), в которые приложение April ставит
 * свои виджеты. Чистые константы без зависимостей; живут в vendor-settings
 * (листовая библиотека), чтобы её подсказки не тянули marketplace-core.
 * Читают: каталог виджетов (marketplace-core) и подсказки настроек вендора.
 *
 * Справочник Битрикса: https://apidocs.bitrix24.ru/api-reference/widgets/placements.html
 */

/** Известные места встройки с русским названием — для админки и подсказок. */
export const KNOWN_WIDGET_PLACES = [
    { code: 'CRM_DEAL_DETAIL_TAB', name: 'Вкладка в карточке сделки' },
    { code: 'CRM_COMPANY_DETAIL_TAB', name: 'Вкладка в карточке компании' },
    { code: 'CRM_LEAD_DETAIL_TAB', name: 'Вкладка в карточке лида' },
    { code: 'CRM_CONTACT_DETAIL_TAB', name: 'Вкладка в карточке контакта' },
    {
        code: 'CRM_DEAL_DETAIL_ACTIVITY',
        name: 'Пункт в меню таймлайна сделки',
    },
    {
        code: 'CRM_COMPANY_DETAIL_ACTIVITY',
        name: 'Пункт в меню таймлайна компании',
    },
    {
        code: 'CRM_LEAD_DETAIL_ACTIVITY',
        name: 'Пункт в меню таймлайна лида',
    },
    {
        code: 'CRM_CONTACT_DETAIL_ACTIVITY',
        name: 'Пункт в меню таймлайна контакта',
    },
    { code: 'TASK_VIEW_TAB', name: 'Вкладка в форме просмотра задачи' },
    { code: 'LEFT_MENU', name: 'Пункт в левом меню' },
] as const satisfies readonly { code: string; name: string }[];

export type KnownWidgetPlaceCode = (typeof KNOWN_WIDGET_PLACES)[number]['code'];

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
