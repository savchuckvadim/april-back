import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';
import type { PortalAppSettingGroupCode } from './app-setting-groups';
import type { AppPartCode, AppWidgetCode } from './app-widgets.registry';

/**
 * РЕЕСТР ВОЗМОЖНОСТЕЙ приложения «April»: часть (отдел продаж / отдел
 * сервиса) → возможность → что ей нужно на портале. Названия, описания и
 * сами настройки здесь не повторяются: возможность ссылается на виджеты
 * (`app-widgets.registry`) и группы настроек (`app-setting-groups`).
 *
 * По реестру админка показывает, что у портала уже стоит. Он ничего не
 * ставит и не включает. Коды стабильны навсегда: на них ссылаются рассылки
 * сотрудников (libs/cabinet), а позже — тарифы.
 *
 * Новая возможность — запись сюда; код, виджет или группа с опечаткой не
 * скомпилируются. Группа настроек обязана принадлежать приложению этой
 * части, а переключатель — быть булевым: это проверяет тест реестра.
 */

/**
 * Известен ли состав: `known` — возможности хватает перечисленных виджетов
 * и настроек; `draft` — состав уточняется: поля, списки, роботы или
 * настройки в других разделах ещё не перечислены.
 */
export const APP_FEATURE_COMPOSITIONS = ['known', 'draft'] as const;
export type AppFeatureComposition = (typeof APP_FEATURE_COMPOSITIONS)[number];

/** Главный переключатель возможности — булева настройка приложения. */
export interface AppFeatureSwitch {
    app: EnumPortalAppCode;
    /** Код настройки в хранилище (snake_case). */
    code: string;
}

interface AppFeatureDefinition {
    code: string;
    part: AppPartCode;
    /** Название по-русски, без кодов. */
    title: string;
    description: string;
    composition: AppFeatureComposition;
    /** Какие виджеты нужны. */
    widgets: readonly AppWidgetCode[];
    /** Где возможность включается и настраивается. */
    settingGroups: readonly PortalAppSettingGroupCode[];
    /** null — одного главного переключателя у возможности нет. */
    enabledSetting: AppFeatureSwitch | null;
    /** Нужны поля, списки или смарт-процессы части на портале. */
    needsEntities: boolean;
}

const KPI_SALES = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
const EVENT_SALES = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales];
const KONSTRUCTOR = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.konstructor];
const SKAP = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.skap];
const EVENT_SERVICE =
    PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventService];

/** Порядок записей — порядок карточек в админке. */
const FEATURES = [
    // --- отдел продаж: экраны ---
    {
        code: 'sales_calls',
        part: 'sales',
        title: 'Звонки',
        description:
            'Экран менеджера в карточках Битрикс24: отчёт о звонке, ' +
            'следующее событие, презентации, заявки.',
        composition: 'draft',
        widgets: ['event-sales'],
        settingGroups: [
            'calls_features',
            'calls_event_signs',
            'calls_checklists',
            'calls_tasks',
            'lead_closing',
            'report_takeover',
            'base_deal',
            'inn_legacy_fields',
        ],
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'sales_konstructor',
        part: 'sales',
        title: 'Конструктор КП',
        description:
            'Коммерческие предложения, счета и договоры из карточки сделки.',
        composition: 'draft',
        widgets: ['konstructor'],
        settingGroups: [
            'konstructor_features',
            'konstructor_alerts',
            'supply_report',
            'supply_handover',
            'onec_invoices',
            'requisites_lookup',
            'invoice_pay_link',
        ],
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'sales_kpi_report',
        part: 'sales',
        title: 'Отчёт KPI',
        description:
            'Показатели отдела продаж по сотрудникам: звонки, события, ' +
            'планы, дневной дайджест.',
        composition: 'draft',
        widgets: ['report-sales'],
        settingGroups: [
            'kpi_report_view',
            'kpi_plans',
            'kpi_day_store',
            'kpi_task_store',
            'kpi_sheet',
            'kpi_digest',
            'kpi_call_view',
            'kpi_sales_visibility',
        ],
        enabledSetting: null,
        needsEntities: true,
    },
    // --- отдел продаж: холодный обзвон ---
    {
        code: 'cold_calls',
        part: 'sales',
        title: 'Холодный обзвон',
        description:
            'Запуск холодного обзвона по компаниям и сделкам и прозвон роботом.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['xo_start', 'pozvon'],
        // У прозвона рубильник — выбранная стадия, а не «да / нет».
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'xo_rescue',
        part: 'sales',
        title: 'Подстраховка холодного обзвона',
        description: 'Досылает холодные обзвоны, которые не дошли.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['xo_rescue'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.xoRescueEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'cold_tmc_rescue',
        part: 'sales',
        title: 'Подстраховка обзвона ТМЦ',
        description: 'Досылает холодные обзвоны ТМЦ, которые не дошли.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['cold_tmc_rescue'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.coldTmcRescueEnabled.code,
        },
        needsEntities: true,
    },
    // --- отдел продаж: заявки ---
    {
        code: 'lead_requests',
        part: 'sales',
        title: 'Заявки: распределение и передача в работу',
        description:
            'Кому достаётся заявка, что делать с повторной и что ' +
            'переносится из неё в сделку.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['lead_distribution', 'lead_repeat', 'lead_to_deal'],
        // Повторная заявка включается выбором режима, а не «да / нет».
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'lead_sla',
        part: 'sales',
        title: 'Заявки: срок принятия',
        description:
            'Заявку не приняли вовремя — она передаётся другому сотруднику, ' +
            'руководитель получает уведомление.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['lead_sla'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.leadIntakeSlaEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'lead_duplicates',
        part: 'sales',
        title: 'Заявки: проверка дублей',
        description:
            'При назначении заявка проверяется на дубли, итог — в её карточке.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['lead_duplicates'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.leadIntakeDuplicateCheckEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'lead_rescue',
        part: 'sales',
        title: 'Заявки: страховка входа',
        description:
            'Находит заявки, которые застряли без назначения, и назначает ' +
            'их повторно.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['lead_rescue'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.leadIntakeRescueEnabled.code,
        },
        needsEntities: true,
    },
    // --- отдел продаж: разборы и аналитика ---
    {
        code: 'call_analysis',
        part: 'sales',
        title: 'Разборы звонков',
        description:
            'Записи звонков переводятся в текст и разбираются: оценки, ' +
            'ошибки, рекомендации.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['call_analysis'],
        // «Резать длинные звонки» — способ распознавания, а не включение
        // разборов: сами разборы включаются в настройках AI портала.
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'ai_analytics',
        part: 'sales',
        title: 'AI-аналитика',
        description:
            'Аналитика по разобранным звонкам: сигналы и повестка ' +
            'руководителю, утренние разборы, отчёт собственнику.',
        composition: 'draft',
        widgets: [],
        settingGroups: [
            'ai_analytics_main',
            'ai_analytics_people',
            'ai_analytics_model',
        ],
        enabledSetting: {
            app: EnumPortalAppCode.kpiSales,
            code: KPI_SALES.aiAnalyticsEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'period_digest',
        part: 'sales',
        title: 'Итоги периода по менеджерам',
        description:
            'Итоги недели и месяца по каждому менеджеру с рекомендациями и ' +
            'целями — руководителю.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['period_digest'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.periodDigestEnabled.code,
        },
        // Считается по уже разобранным звонкам: полей и стадий не читает.
        needsEntities: false,
    },
    // --- отдел продаж: порядок в сделках ---
    {
        code: 'deal_movement',
        part: 'sales',
        title: 'Движение сделок',
        description:
            'Каждую ночь открытые сделки получают статус: движется, без ' +
            'продвижения, без внимания, под риском.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['deal_movement'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.dealMovementEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'deal_audit',
        part: 'sales',
        title: 'Аудит сделок',
        description:
            'Находит забытые и застрявшие сделки и присылает сводки ' +
            'сотрудникам и руководителям.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['deal_audit'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.dealAuditEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'duplicate_report',
        part: 'sales',
        title: 'Отчёт по дублям сделок',
        description:
            'Еженедельная задача руководителю с таблицей клиентов, у ' +
            'которых несколько открытых сделок.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['duplicate_report'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.duplicateReportEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'reject_revive',
        part: 'sales',
        title: 'Реанимация отказников',
        description:
            'Через заданный срок возвращает отказные сделки в холодный обзвон.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['reject_revive'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.rejectReviveEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'tmc_approval_rescue',
        part: 'sales',
        title: 'Подстраховка согласования заявок ТМЦ',
        description:
            'Планирует презентацию по утверждённой заявке телемаркетинга, ' +
            'если робот её не передал.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['tmc_approval_rescue'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.tmcApprovalRescueEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'tmc_request_watch',
        part: 'sales',
        title: 'Присмотр за заявками ТМЦ',
        description:
            'Обрабатывает отклонённые заявки телемаркетинга, напоминает о ' +
            'ждущих и переводит отставшие сделки.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['tmc_request_watch'],
        enabledSetting: {
            app: EnumPortalAppCode.eventSales,
            code: EVENT_SALES.tmcRequestWatchEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'data_import',
        part: 'sales',
        title: 'Загрузка базы клиентов',
        description:
            'Загрузка компаний и контактов из файла в Битрикс24 без ' +
            'перегрузки портала.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['data_import'],
        enabledSetting: null,
        needsEntities: true,
    },
    // --- отдел сервиса ---
    // Своих групп настроек у «Звонков» и отчёта сервиса нет; конструктор у
    // отделов общий — и страница, и настройки.
    {
        code: 'service_calls',
        part: 'service',
        title: 'Звонки',
        description:
            'Экран сотрудника сервиса в карточках Битрикс24: отчёт о звонке ' +
            'и следующее событие.',
        composition: 'draft',
        widgets: ['event-service'],
        settingGroups: [],
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'service_signals',
        part: 'service',
        title: 'Сервисные сигналы',
        description:
            'Новые задачи «Сервисный сигнал» сами попадают в историю работы ' +
            'с клиентом и связываются с контактом и сделкой.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['service_signals'],
        enabledSetting: {
            app: EnumPortalAppCode.eventService,
            code: EVENT_SERVICE.signalsEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'service_deal_schedules',
        part: 'service',
        title: 'Сервисные сделки по расписанию',
        description:
            'Сделки сами переходят по стадиям к концу договора, раз в неделю ' +
            'проверяется заполнение и пересчитываются акты.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['service_deal_schedules'],
        // Три расписания — три переключателя.
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'service_konstructor',
        part: 'service',
        title: 'Конструктор КП',
        description:
            'Коммерческие предложения, счета и договоры для действующих ' +
            'клиентов.',
        composition: 'draft',
        widgets: ['konstructor-service'],
        settingGroups: [
            'konstructor_features',
            'konstructor_alerts',
            'supply_report',
            'onec_invoices',
            'requisites_lookup',
            'invoice_pay_link',
        ],
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'service_kpi_report',
        part: 'service',
        title: 'Отчёт KPI',
        description: 'Показатели отдела сервиса по сотрудникам.',
        composition: 'draft',
        widgets: ['report-service'],
        settingGroups: [],
        enabledSetting: null,
        needsEntities: true,
    },
    {
        code: 'init_deal_rescue',
        part: 'service',
        title: 'Подстраховка сервисной сделки после поставки',
        description:
            'Создаёт сервисную сделку по закрытой заявке на поставку, если ' +
            'робот её не завёл.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['init_deal_rescue'],
        enabledSetting: {
            app: EnumPortalAppCode.konstructor,
            code: KONSTRUCTOR.initDealRescueEnabled.code,
        },
        needsEntities: true,
    },
    {
        code: 'skap_import',
        part: 'service',
        title: 'Импорт статистики СКАП',
        description:
            'Забирает выгрузки СКАП с Диска Битрикс24 и раскладывает их по ' +
            'клиентам.',
        composition: 'draft',
        widgets: [],
        settingGroups: ['skap_import'],
        enabledSetting: {
            app: EnumPortalAppCode.skap,
            code: SKAP.enabled.code,
        },
        needsEntities: true,
    },
] as const satisfies readonly AppFeatureDefinition[];

export type AppFeatureCode = (typeof FEATURES)[number]['code'];

/** Возможность приложения: часть и что ей нужно на портале. */
export interface AppFeature extends AppFeatureDefinition {
    code: AppFeatureCode;
}

export const APP_FEATURES: readonly AppFeature[] = FEATURES;

/** Runtime-массив кодов возможностей — для проверок и Swagger. */
export const APP_FEATURE_CODES: readonly AppFeatureCode[] = APP_FEATURES.map(
    feature => feature.code,
);
