import {
    REPORT_VIEW_COMMON_TAB_NAMES,
    REPORT_VIEW_LABEL_LIMITS,
} from '@lib/portal-lib/store/app-settings';
import type { VendorSettingKey } from '@lib/vendor-settings';

/** Тег Swagger: страница «Настройки отчёта» — часть отчёта KPI. */
export const PORTAL_VIEW_SWAGGER_TAG = 'Sales Report' as const;

/** Префикс ручек вида отчёта портала. */
export const PORTAL_VIEW_ROUTE_PREFIX = 'kpi-report/portal-view' as const;

export const PORTAL_VIEW_ROUTES = {
    get: 'get',
    save: 'save',
} as const;

/** Настройка вендора: адрес чата открытой линии поддержки для клиентов. */
export const PORTAL_VIEW_SUPPORT_URL_SETTING: VendorSettingKey =
    'SUPPORT_CHAT_URL';

/** Откуда бейдж в списке вариантов: общий справочник или пункт методики. */
export const PORTAL_VIEW_BADGE_GROUPS = ['general', 'methodology'] as const;
export type PortalViewBadgeGroup = (typeof PORTAL_VIEW_BADGE_GROUPS)[number];

/**
 * Группы каталога показателей (свои названия): колонки событий, бакеты
 * звонков, колонки планов.
 */
export const PORTAL_VIEW_INDICATOR_GROUPS = [
    'events',
    'callings',
    'plans',
] as const;
export type PortalViewIndicatorGroup =
    (typeof PORTAL_VIEW_INDICATOR_GROUPS)[number];

/** Приставка идентификатора бейджа пункта методики: `m:<код пункта>`. */
export const PORTAL_VIEW_METHODOLOGY_PREFIX = 'm:' as const;

/**
 * Пределы запроса сохранения: список вкладок, список бейджей, длина id
 * бейджа, список скрытых плановых колонок; свои названия — длина и число
 * записей (общие с настройкой портала).
 */
export const PORTAL_VIEW_LIMITS = {
    tabs: 20,
    badges: 60,
    badgeIdLength: 80,
    planColumns: 20,
    columns: 200,
    labelLength: REPORT_VIEW_LABEL_LIMITS.nameLength,
    labels: REPORT_VIEW_LABEL_LIMITS.entries,
} as const;

/**
 * Идентификатор бейджа: код общего бейджа (`step_missing`) либо пункта
 * методики с приставкой (`m:cold.utp_unique`) — строчная латиница, цифры и
 * разделители «.», «_», «-» внутри.
 */
export const PORTAL_VIEW_BADGE_ID_PATTERN =
    /^(m:)?[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

export const PORTAL_VIEW_MESSAGES = {
    forbidden: 'Настройки отчёта меняет руководитель группы и выше',
    tableViewForbidden:
        'Вид отчёта портала по умолчанию (таблицы, колонки, быстрые периоды) меняет только суперпользователь',
    tableHeaderMode:
        'Неизвестный вид шапки таблиц: можно полные названия, короткие названия или иконки',
    tableViewFlag:
        'Переключатель вида отчёта портала (группы колонок, быстрые периоды, колонки всем) — «да» или «нет»',
    unknownBadge: 'Неизвестный бейдж в списке основных',
    badgePattern:
        'Бейдж — строчная латиница, цифры и знаки «.», «_», «-»; пункт методики — с приставкой «m:»',
    unknownTab: 'Неизвестная вкладка отчёта в списке скрытых',
    noCommonTab: `Нельзя скрыть сразу все вкладки, которые видят все сотрудники (${REPORT_VIEW_COMMON_TAB_NAMES}): оставьте хотя бы одну из этих вкладок`,
    unknownLabel: 'Неизвестный показатель в своих названиях',
    labelsShape:
        'Свои названия — объект «ключ показателя → название» без вложенных значений',
    labelKey:
        'Ключ своего названия — «ev:», «call:» или «plan:» и код показателя: строчная латиница, цифры и «_»',
    labelTooLong: `Своё название — не длиннее ${REPORT_VIEW_LABEL_LIMITS.nameLength} знаков`,
    tooManyLabels: `Своих названий — не больше ${REPORT_VIEW_LABEL_LIMITS.entries}`,
    unknownPlanColumn:
        'Неизвестный плановый показатель в списке скрытых колонок планов',
    callViewShape: 'Вид разбора звонка — объект с полями настроек',
    callViewMode:
        'Неизвестная раскладка страницы разбора: можно полный разбор или разбор «от цели»',
    callViewRecommendations:
        'Неизвестный вариант «кому показывать рекомендации»: можно всем, только руководителям или никому',
    callViewFlag: 'Переключатель вида разбора звонка — «да» или «нет»',
    tagCode: 'Признак — строчная латиница и цифры, слова через одиночный «_»',
    columnCode:
        'Показатель — код колонки событий: строчная латиница, цифры и «_»',
} as const;

export type PortalViewMessageCode = keyof typeof PORTAL_VIEW_MESSAGES;

/** Подписи сохраняемых полей — для строки журнала «кто что менял». */
export const PORTAL_VIEW_FIELD_LABELS = {
    tabsHidden: 'скрытые вкладки',
    chartsEnabled: 'графики',
    badgesMain: 'основные бейджи',
    labels: 'названия показателей',
    plansEvents: 'колонки планов в событиях',
    plansMerged: 'колонки планов в объединённом отчёте',
    plansCallings: 'колонки планов в звонках',
    airtimeMerged: 'эфирное время в объединённом отчёте',
    planColumnsHidden: 'какие планы колонками',
    dueEnabled: 'показатели «К исполнению»',
    decisionCallsEnabled: 'звонки по решению отдельно',
    tasksOverdueEnabled: 'просрочки по задачам',
    tagColumns: 'подколонки признаков',
    clientTypeSplit: 'разрез по типу клиента',
    clientTypeCommerceMerge: 'ИП, физлица и адвокаты — коммерция',
    takenToWorkEnabled: 'колонки «Взято в работу»',
    takenToWorkCommerceTypes: 'коммерция в «Взято в работу»',
    sentToDecisionEnabled: 'колонка «На решение»',
    tableGroups: 'группы колонок по умолчанию',
    tableHeaderMode: 'шапка таблиц по умолчанию',
    quickPeriods: 'быстрые периоды в шапке',
    defaultColumns: 'колонки по умолчанию',
    applyColumnsToAll: 'колонки по умолчанию — всем',
    callView: 'вид разбора звонка',
} as const;
