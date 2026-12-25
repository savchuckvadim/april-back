import type { WidgetPlaceInfo } from './vendor-settings.widget-places';

/** Места встройки Битрикс24 вне CRM: задачи, чаты, телефония и остальное. */
export const PORTAL_WIDGET_PLACES = [
    // Задачи
    {
        code: 'TASK_VIEW_TAB',
        name: 'Вкладка в форме просмотра задачи',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_VIEW_SIDEBAR',
        name: 'Блок в боковой панели задачи',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_VIEW_TOP_PANEL',
        name: 'Кнопка в верхней панели задачи',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_LIST_CONTEXT_MENU',
        name: 'Пункт в меню задачи в списке задач',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_USER_LIST_TOOLBAR',
        name: 'Кнопка над списком задач сотрудника',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_GROUP_LIST_TOOLBAR',
        name: 'Кнопка над списком задач группы',
        section: 'tasks',
        scope: 'task',
    },
    {
        code: 'TASK_ROBOT_DESIGNER_TOOLBAR',
        name: 'Кнопка в настройке роботов для задач',
        section: 'tasks',
        scope: 'task',
    },
    // Чаты
    {
        code: 'IM_NAVIGATION',
        name: 'Пункт в панели навигации мессенджера',
        section: 'chats',
        scope: 'im',
    },
    {
        code: 'IM_SIDEBAR',
        name: 'Блок в боковой панели чата',
        section: 'chats',
        scope: 'im',
    },
    {
        code: 'IM_TEXTAREA',
        name: 'Кнопка у поля ввода сообщения в чате',
        section: 'chats',
        scope: 'im',
    },
    {
        code: 'IM_CONTEXT_MENU',
        name: 'Пункт в меню сообщения в чате',
        section: 'chats',
        scope: 'im',
    },
    {
        code: 'IMMOBILE_CONTEXT_MENU',
        name: 'Пункт в меню сообщения в мобильном приложении',
        section: 'chats',
        scope: 'im',
    },
    // Телефония
    {
        code: 'CALL_CARD',
        name: 'Вкладка в карточке звонка',
        section: 'telephony',
        scope: 'telephony',
    },
    {
        code: 'TELEPHONY_ANALYTICS_MENU',
        name: 'Пункт в меню аналитики телефонии',
        section: 'telephony',
        scope: 'telephony',
    },
    // Сотрудники и календарь
    {
        code: 'USER_PROFILE_MENU',
        name: 'Пункт в меню профиля сотрудника',
        section: 'profile',
        scope: 'user',
    },
    {
        code: 'USER_PROFILE_TOOLBAR',
        name: 'Кнопка в профиле сотрудника',
        section: 'profile',
        scope: 'user',
    },
    {
        code: 'CALENDAR_GRIDVIEW',
        name: 'Свой вид календаря',
        section: 'profile',
        scope: 'calendar',
    },
    // Группы и проекты
    {
        code: 'SONET_GROUP_DETAIL_TAB',
        name: 'Вкладка в группе или проекте',
        section: 'groups',
        scope: 'sonet_group',
    },
    {
        code: 'SONET_GROUP_TOOLBAR',
        name: 'Кнопка в группе или проекте',
        section: 'groups',
        scope: 'sonet_group',
    },
    {
        code: 'SONET_GROUP_ROBOT_DESIGNER_TOOLBAR',
        name: 'Кнопка в настройке роботов группы или проекта',
        section: 'groups',
        scope: 'sonet_group',
    },
    // Прочее
    {
        code: 'LEFT_MENU',
        name: 'Пункт в левом меню',
        section: 'other',
        scope: null,
    },
    {
        code: 'REST_APP_URI',
        name: 'Открытие приложения по ссылке',
        section: 'other',
        scope: null,
    },
    {
        code: 'PAGE_BACKGROUND_WORKER',
        name: 'Скрытый виджет на всех страницах',
        section: 'other',
        scope: null,
    },
    {
        code: 'BI_ANALYTICS_MENU',
        name: 'Пункт в меню BI-аналитики',
        section: 'other',
        scope: null,
    },
    {
        code: 'CONTACT_CENTER',
        name: 'Плитка в контакт-центре',
        section: 'other',
        scope: 'contact_center',
    },
] as const satisfies readonly WidgetPlaceInfo[];
