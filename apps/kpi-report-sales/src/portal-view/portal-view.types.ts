import type {
    CallViewSettings,
    EnumPortalAppCode,
    PortalAppSettingsPatch,
    PortalAppSettingsValues,
    ReportViewLabels,
    ReportViewTableHeader,
    ReportViewPlanColumnCode,
    ReportViewTabCode,
    ReportViewTagColumn,
} from '@lib/portal-lib/store/app-settings';
import type {
    PortalViewBadgeGroup,
    PortalViewIndicatorGroup,
} from './portal-view.const';

type KpiSalesSettings = PortalAppSettingsValues<
    typeof EnumPortalAppCode.kpiSales
>;

/** Ключи схемы `[kpiSales]`, из которых собирается вид отчёта. */
export const PORTAL_VIEW_SETTING_KEYS = [
    'reportViewTabsHidden',
    'reportViewChartsEnabled',
    'reportViewBadgesMain',
    'reportViewLabels',
    'reportViewPlansEvents',
    'reportViewPlansMerged',
    'reportViewPlansCallings',
    'reportViewAirtimeMerged',
    'reportViewPlanColumnsHidden',
    'reportViewDueEnabled',
    'reportViewDecisionCalls',
    'reportViewTasksOverdue',
    'reportViewTagColumns',
    'reportViewClientTypeSplit',
    'reportViewClientTypeCommerceMerge',
    // Колонки автоматических признаков (17.12.2026).
    'reportViewTakenToWork',
    'reportViewTakenToWorkCommerceTypes',
    'reportViewSentToDecision',
    // Вид таблиц по умолчанию (группы колонок, шапка): та же страница настроек.
    'reportViewTableGroups',
    'reportViewTableHeader',
    'reportViewQuickPeriods',
    // Колонки таблицы событий по умолчанию (28.12.2026).
    'reportViewColumns',
    'reportViewColumnsForAllAt',
    'reportViewUpdatedBy',
    'reportViewUpdatedAt',
    // Вид разбора звонка (CALL_VIEW_SETTING_KEYS): та же страница настроек.
    'callViewMode',
    'callViewHideScores',
    'callViewHideBase',
    'callViewHideChecklists',
    'callViewRecommendations',
    'callViewSummaryNumber',
] as const;

/** Сохранённые значения вида отчёта (как их отдаёт PortalAppSettingsService). */
export type PortalViewSettingValues = Pick<
    KpiSalesSettings,
    (typeof PORTAL_VIEW_SETTING_KEYS)[number]
>;

/** Патч ключей вида отчёта для PortalAppSettingsService.save. */
export type PortalViewSettingsPatch = Pick<
    PortalAppSettingsPatch<typeof EnumPortalAppCode.kpiSales>,
    (typeof PORTAL_VIEW_SETTING_KEYS)[number]
>;

/**
 * Свои названия показателей и колонки планов в таблицах отчёта — часть
 * вида отчёта, которую разбирает и собирает portal-view-labels.util.
 */
export interface PortalViewLabelsState {
    /** Свои названия: ключ показателя (`ev:`/`call:`/`plan:` и код) → название. */
    labels: ReportViewLabels;
    /** Колонки планов на вкладках «Все» и «События». */
    plansEvents: boolean;
    /** Колонки планов в «Объединённом отчёте». */
    plansMerged: boolean;
    /** Колонки планов на вкладке «Звонки». */
    plansCallings: boolean;
    /** Колонка «Эфирное время» в «Объединённом отчёте». */
    airtimeMerged: boolean;
    /** Плановые показатели, чью колонку не выводить: известные коды, без дублей. */
    planColumnsHidden: ReportViewPlanColumnCode[];
}

/**
 * Вид отчёта портала: что скрыто, графики, основные бейджи списка
 * разборов, свои названия показателей и колонки планов.
 */
export interface PortalViewState extends PortalViewLabelsState {
    /** Скрытые вкладки: только известные коды, без дублей. */
    tabsHidden: ReportViewTabCode[];
    chartsEnabled: boolean;
    /** Идентификаторы основных бейджей в порядке показа; пусто — набор по умолчанию. */
    badgesMain: string[];
    /**
     * Показатели «К исполнению» в таблице событий (запланировано на период по
     * дате следующей коммуникации). Выключено — бэк их не считает и не отдаёт.
     */
    dueEnabled: boolean;
    /**
     * Звонки по решению отдельными колонками «в т. ч.» (в «Звонке» и сводных
     * они остаются). Выключено — бэк их не считает и не отдаёт.
     */
    decisionCallsEnabled: boolean;
    /** Колонка «Просрочено (задачи)» в конце таблицы событий. */
    tasksOverdueEnabled: boolean;
    /** Подколонки «в т. ч. <признак>»: признак → показатели. */
    tagColumns: ReportViewTagColumn[];
    /** Показатели (и подколонки признаков) с разрезом по типу клиента. */
    clientTypeSplit: string[];
    /**
     * «ИП, физлица и адвокаты — коммерция» (переключатель «Настроек
     * отчёта»): каталог показывает подколонки «тип не задан» вместо
     * «прочих». Поле есть только у включённого — иначе ответ прежний.
     */
    clientTypeCommerceMerge?: boolean;
    /** Колонки «Взято в работу» (всего, бюджет, коммерция) в конце таблицы событий. */
    takenToWorkEnabled: boolean;
    /** Коды «Тип Клиента», которые «Взято в работу: коммерсы» считает коммерцией. */
    takenToWorkCommerceTypes: string[];
    /** Колонка «На решение» в конце таблицы событий. */
    sentToDecisionEnabled: boolean;
    /**
     * Вид таблиц по умолчанию: группы колонок в шапке. Для тех, кто не
     * менял свою «Мою таблицу»; не задано — выключено (как до 15.12).
     */
    tableGroups: boolean;
    /** Вид шапки таблиц по умолчанию; не задано — полные названия. */
    tableHeaderMode: ReportViewTableHeader;
    /**
     * Быстрые периоды в шапке отчёта («День / Неделя / Месяц», стрелки);
     * не задано — выключено (как до 15.12).
     */
    quickPeriods: boolean;
    /**
     * Колонки таблицы событий для тех, кто не выбирал их сам: коды
     * показателей. Пусто — видны все.
     */
    defaultColumns: string[];
    /**
     * Когда набор колонок применили всем (ISO): личный выбор, сделанный
     * раньше, не действует. null — не применяли.
     */
    columnsForAllAt: string | null;
    /** Вид разбора звонка: раскладка и что скрыто; не задано — прежний вид. */
    callView: CallViewSettings;
    /** «Фамилия Имя» того, кто менял последним; null — не меняли. */
    updatedBy: string | null;
    /** Когда меняли последний раз (ISO); null — не меняли. */
    updatedAt: string | null;
}

/** Какие поля вида отчёта меняет запрос сохранения (отсутствует — не трогать). */
export interface PortalViewChanges extends Partial<PortalViewLabelsState> {
    tabsHidden?: ReportViewTabCode[];
    chartsEnabled?: boolean;
    badgesMain?: string[];
    dueEnabled?: boolean;
    decisionCallsEnabled?: boolean;
    tasksOverdueEnabled?: boolean;
    tagColumns?: ReportViewTagColumn[];
    clientTypeSplit?: string[];
    /** «ИП, физлица и адвокаты — коммерция» в разрезе по типу клиента. */
    clientTypeCommerceMerge?: boolean;
    takenToWorkEnabled?: boolean;
    takenToWorkCommerceTypes?: string[];
    sentToDecisionEnabled?: boolean;
    /** Группы колонок в шапке по умолчанию (только суперпользователь). */
    tableGroups?: boolean;
    /** Вид шапки таблиц по умолчанию (только суперпользователь). */
    tableHeaderMode?: ReportViewTableHeader;
    /** Быстрые периоды в шапке отчёта (только суперпользователь). */
    quickPeriods?: boolean;
    /** Колонки таблицы событий по умолчанию (только суперпользователь). */
    defaultColumns?: string[];
    /** Применить колонки портала всем (только суперпользователь). */
    applyColumnsToAll?: boolean;
    /** Только переданные поля вида разбора; пустой объект не передаётся. */
    callView?: Partial<CallViewSettings>;
}

/** Кто и когда сохранил: пишется в служебные ключи вида отчёта. */
export interface PortalViewStamp {
    updatedBy: string;
    updatedAt: string;
}

export interface PortalViewTabOption {
    code: string;
    name: string;
    /** Вкладку видят все сотрудники: хотя бы одна такая остаётся видимой. */
    common: boolean;
}

export interface PortalViewBadgeOption {
    id: string;
    title: string;
    hint: string | null;
    group: PortalViewBadgeGroup;
    callTypes: string[];
    mainByDefault: boolean;
}

export interface PortalViewMethodologyInfo {
    code: string;
    title: string;
}

/**
 * Показатель отчёта, которому можно задать своё название: колонка событий,
 * бакет звонков или колонка плана.
 */
export interface PortalViewIndicator {
    /** Ключ своего названия: `ev:<innerCode>`, `call:<id>`, `plan:<код>`. */
    key: string;
    group: PortalViewIndicatorGroup;
    /** Исходное название, как в отчёте (лишние пробелы убраны). */
    name: string;
    /** У колонки плана — ключ показателя-факта; у остальных — null. */
    factKey: string | null;
}

/** Признак события, по которому можно завести подколонку. */
export interface PortalViewTagOption {
    code: string;
    title: string;
}

export interface PortalViewOptions {
    tabs: PortalViewTabOption[];
    badges: PortalViewBadgeOption[];
    methodology: PortalViewMethodologyInfo | null;
    /** Каталог показателей портала для своих названий и колонок планов. */
    indicators: PortalViewIndicator[];
    /** Признаки портала (каталог «Звонков» и автоматические) для подколонок. */
    tags: PortalViewTagOption[];
    /**
     * Коды колонок событий, у которых могут быть подколонки (действия и
     * сводные «План»/«Результативные»; не «К исполнению» и не подколонки).
     */
    breakdownBases: string[];
}

/** Пункт методики, как его отдаёт источник пунктов списка разборов. */
export interface PortalViewPointDef {
    code: string;
    /** Короткая подпись плашки. */
    label: string;
    /** Полная формулировка пункта. */
    title: string;
    callTypes: readonly string[];
    main: boolean;
}

/** Действующая методика портала и её пункты (контракт CallListPointsProvider). */
export interface PortalViewPointsSnapshot {
    methodology: PortalViewMethodologyInfo | null;
    defs: readonly PortalViewPointDef[];
}
