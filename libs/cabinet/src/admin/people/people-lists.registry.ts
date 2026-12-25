import {
    type AppFeatureCode,
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '@lib/portal-lib/store/app-settings';

/** Коды списков людей — так их знает фронт (вкладка «Сотрудники»). */
export const PEOPLE_LIST_CODES = [
    'part_op',
    'part_os',
    'part_tmc',
    'owner_report',
    'calls_rop',
    'calls_digest_all',
    'deal_audit',
    'period_digest',
] as const;
export type PeopleListCode = (typeof PEOPLE_LIST_CODES)[number];

/** Принадлежность (где работает) или подписка (что получает). */
export const PEOPLE_LIST_KINDS = ['part', 'subscription'] as const;
export type PeopleListKind = (typeof PEOPLE_LIST_KINDS)[number];

export interface PeopleListDefinition {
    code: PeopleListCode;
    kind: PeopleListKind;
    /** Приложение, в настройках которого лежит список. */
    app: EnumPortalAppCode;
    /** Код настройки: ID пользователей Битрикса через запятую. */
    settingCode: string;
    title: string;
    description: string;
    /** Возможность портала, к которой относится рассылка. */
    feature?: AppFeatureCode;
}

const PORTAL = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.portal];
const KPI_SALES = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
const EVENT_SALES = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales];

/**
 * Списки людей портала: в каком отделе человек работает и какие рассылки
 * получает. Сами списки живут в настройках портала (ID пользователей
 * Битрикса), здесь — где какой лежит и как называется по-русски.
 *
 * Новый список — строка сюда и код в {@link PEOPLE_LIST_CODES}; порядок
 * строк — порядок колонок на экране.
 */
export const PEOPLE_LISTS: readonly PeopleListDefinition[] = [
    {
        code: 'part_op',
        kind: 'part',
        app: EnumPortalAppCode.portal,
        settingCode: PORTAL.peoplePartOpUserIds.code,
        title: 'ОП',
        description: 'Работает в отделе продаж.',
    },
    {
        code: 'part_os',
        kind: 'part',
        app: EnumPortalAppCode.portal,
        settingCode: PORTAL.peoplePartOsUserIds.code,
        title: 'ОС',
        description: 'Работает в отделе сервиса.',
    },
    {
        code: 'part_tmc',
        kind: 'part',
        app: EnumPortalAppCode.portal,
        settingCode: PORTAL.peoplePartTmcUserIds.code,
        title: 'ТМЦ',
        description: 'Работает в телемаркетинге: назначает презентации.',
    },
    {
        code: 'owner_report',
        kind: 'subscription',
        app: EnumPortalAppCode.kpiSales,
        settingCode: KPI_SALES.aiAnalyticsOwnerReportUserIds.code,
        title: 'Отчёт собственнику',
        description:
            'Личное сообщение в Битрикс24: цифры за период и ссылка на PDF.',
        feature: 'ai_analytics',
    },
    {
        code: 'calls_rop',
        kind: 'subscription',
        app: EnumPortalAppCode.kpiSales,
        settingCode: KPI_SALES.aiAnalyticsRopUserIds.code,
        title: 'Звонки: сигналы и повестка недели',
        description:
            'Сигналы по разобранным звонкам и повестка недели руководителю ' +
            'отдела продаж (понедельник, 08:30).',
        feature: 'ai_analytics',
    },
    {
        code: 'calls_digest_all',
        kind: 'subscription',
        app: EnumPortalAppCode.kpiSales,
        settingCode: KPI_SALES.aiAnalyticsDigestAllUserIds.code,
        title: 'Звонки: утренняя сводка по всем',
        description:
            'Сводка по звонкам всех менеджеров портала каждое утро, 08:00.',
        feature: 'ai_analytics',
    },
    {
        code: 'deal_audit',
        kind: 'subscription',
        app: EnumPortalAppCode.eventSales,
        settingCode: EVENT_SALES.dealAuditDigestUserIds.code,
        title: 'Аудит сделок: общая сводка',
        description: 'Забытые сделки по всем отделам и подотделам портала.',
        feature: 'deal_audit',
    },
    {
        code: 'period_digest',
        kind: 'subscription',
        app: EnumPortalAppCode.eventSales,
        settingCode: EVENT_SALES.periodDigestUserIds.code,
        title: 'Итоги периода',
        description: 'Итоги по всем менеджерам отделов продаж портала.',
        feature: 'period_digest',
    },
];

const LIST_BY_CODE = new Map<string, PeopleListDefinition>(
    PEOPLE_LISTS.map(list => [list.code, list]),
);

/** Список по коду из запроса; null — такого списка нет. */
export function findPeopleList(code: string): PeopleListDefinition | null {
    return LIST_BY_CODE.get(code) ?? null;
}
