import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    getStoredAppSettingKeys,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingDescriptor,
    PortalAppSettingType,
} from '../portal-app-settings.schema';
import { PortalAppSettingsRecord } from '../portal-app-settings.repository';
import { PortalAppSettingsService } from '../portal-app-settings.service';

/**
 * Ключи AI-аналитики ОП в реестре kpi-sales — контракт Фазы 1a (план
 * ai/tasks/ai-sales-analytics-plan.md, §9). Их читают контроллер витрины,
 * планировщик рассылок и алерты event-sales через
 * PortalAppSettingsService.resolve(domain, kpiSales): разошедшийся код,
 * тип или дефолт молча включил бы рассылки на всех порталах или спрятал
 * вкладку у тех, кто её включил.
 */

const APP = EnumPortalAppCode.kpiSales;
const DOMAIN = 'gsirk.bitrix24.ru';

/** Контракт: ключ схемы → snake_case-код в JSON, тип, дефолт кода. */
const CONTRACT: Record<
    string,
    {
        code: string;
        type: PortalAppSettingType;
        default: boolean | string | number;
    }
> = {
    // Видимость рядовых в KPI-отчёте (04.11.2026): дефолт own = как раньше.
    visibilityEmployeeDefault: {
        code: 'visibility_employee_default',
        type: 'string',
        default: 'own',
    },
    // «Загрузка данных» (импорт базы клиентов): бережность к порталу.
    dataImportBatchSize: {
        code: 'data_import_batch_size',
        type: 'number',
        default: 50,
    },
    dataImportBatchPauseMs: {
        code: 'data_import_batch_pause_ms',
        type: 'number',
        default: 3000,
    },
    dataImportMaxParallel: {
        code: 'data_import_max_parallel',
        type: 'number',
        default: 3,
    },
    dataImportMaxRows: {
        code: 'data_import_max_rows',
        type: 'number',
        default: 20000,
    },
    dataImportFieldMap: {
        code: 'data_import_field_map',
        type: 'string',
        default: '',
    },
    // Вид KPI-отчёта (страница «Настройки отчёта»): по умолчанию видно всё.
    reportViewTabsHidden: {
        code: 'report_view_tabs_hidden',
        type: 'string',
        default: '',
    },
    reportViewChartsEnabled: {
        code: 'report_view_charts_enabled',
        type: 'boolean',
        default: true,
    },
    reportViewBadgesMain: {
        code: 'report_view_badges_main',
        type: 'string',
        default: '',
    },
    // Свои названия и колонки планов (26.11.2026): по умолчанию выключено.
    reportViewLabels: {
        code: 'report_view_labels',
        type: 'string',
        default: '',
    },
    reportViewPlansEvents: {
        code: 'report_view_plans_events',
        type: 'boolean',
        default: false,
    },
    reportViewPlansMerged: {
        code: 'report_view_plans_merged',
        type: 'boolean',
        default: false,
    },
    reportViewPlansCallings: {
        code: 'report_view_plans_callings',
        type: 'boolean',
        default: false,
    },
    // Эфирное время в объединённом отчёте (28.12.2026): выключено.
    reportViewAirtimeMerged: {
        code: 'report_view_airtime_merged',
        type: 'boolean',
        default: false,
    },
    reportViewPlanColumnsHidden: {
        code: 'report_view_plan_columns_hidden',
        type: 'string',
        default: '',
    },
    // Показатели «К исполнению» (09.12.2026): по умолчанию выключено —
    // колонок нет и запросов в Битрикс ради них отчёт не делает.
    reportViewDueEnabled: {
        code: 'report_view_due_enabled',
        type: 'boolean',
        default: false,
    },
    // Звонки по решению отдельными колонками (10.12.2026): по умолчанию
    // выключено — колонок нет и запросов ради них отчёт не делает.
    reportViewDecisionCalls: {
        code: 'report_view_decision_calls',
        type: 'boolean',
        default: false,
    },
    // Подколонки признаков и разрез по типу клиента (10.12.2026): пусто —
    // подколонок нет; просрочки по задачам — выключены.
    reportViewTagColumns: {
        code: 'report_view_tag_columns',
        type: 'string',
        default: '',
    },
    reportViewClientTypeSplit: {
        code: 'report_view_client_type_split',
        type: 'string',
        default: '',
    },
    reportViewClientTypeCommerceMerge: {
        code: 'report_view_client_type_commerce_merge',
        type: 'boolean',
        default: false,
    },
    reportViewTasksOverdue: {
        code: 'report_view_tasks_overdue',
        type: 'boolean',
        default: false,
    },
    // «Взято в работу» и «На решение» (17.12.2026): выключено; коммерция —
    // Коммерческие, ИП, физлица, адвокаты.
    reportViewTakenToWork: {
        code: 'report_view_taken_to_work',
        type: 'boolean',
        default: false,
    },
    reportViewTakenToWorkCommerceTypes: {
        code: 'report_view_taken_to_work_commerce_types',
        type: 'string',
        default: 'commerc,ip,fiz,layer',
    },
    reportViewSentToDecision: {
        code: 'report_view_sent_to_decision',
        type: 'boolean',
        default: false,
    },
    // Вид таблиц по умолчанию (15.12.2026): групп нет, полные названия —
    // как до 15.12.
    reportViewTableGroups: {
        code: 'report_view_table_groups',
        type: 'boolean',
        default: false,
    },
    // Быстрые периоды в шапке (15.12.2026): по умолчанию выключено.
    reportViewQuickPeriods: {
        code: 'report_view_quick_periods',
        type: 'boolean',
        default: false,
    },
    reportViewTableHeader: {
        code: 'report_view_table_header',
        type: 'string',
        default: 'full',
    },
    // Колонки отчёта по умолчанию (28.12.2026): пусто — видны все.
    reportViewColumns: {
        code: 'report_view_columns',
        type: 'string',
        default: '',
    },
    reportViewColumnsForAllAt: {
        code: 'report_view_columns_for_all_at',
        type: 'string',
        default: '',
    },
    // Дайджест: задачи Битрикса рядом с «План CRM» (12.12.2026) — выключено.
    digestTasksEnabled: {
        code: 'digest_tasks_enabled',
        type: 'boolean',
        default: false,
    },
    // Фоновое обновление готовой копии дайджеста (22.12.2026) — раз в 15 минут.
    digestRefreshIntervalMin: {
        code: 'digest_refresh_interval_min',
        type: 'number',
        default: 15,
    },
    // Планы по дням (15.12.2026) — выключено: план из полей, как раньше.
    reportPlansByDay: {
        code: 'report_plans_by_day',
        type: 'boolean',
        default: false,
    },
    // Хранилище показателей KPI по дням (14.12.2026) — выключено.
    reportDayStoreMode: {
        code: 'report_day_store_mode',
        type: 'string',
        default: 'off',
    },
    // Дочитка записей по расписанию (22.12.2026) — раз в 10 минут.
    reportDayStoreTopUpIntervalMin: {
        code: 'report_day_store_top_up_interval_min',
        type: 'number',
        default: 10,
    },
    // Задачи группы обзвона в базе (18.12 и 22.12.2026) — выключено,
    // дочитка в рабочее время раз в 15 минут.
    reportTaskStoreMode: {
        code: 'report_task_store_mode',
        type: 'string',
        default: 'off',
    },
    reportTaskStoreRefreshIntervalMin: {
        code: 'report_task_store_refresh_interval_min',
        type: 'number',
        default: 15,
    },
    // Запись KPI в Google-таблицу клиента (21.12.2026) — выключено.
    reportSheetEnabled: {
        code: 'report_sheet_enabled',
        type: 'boolean',
        default: false,
    },
    reportSheetSpreadsheet: {
        code: 'report_sheet_spreadsheet',
        type: 'string',
        default: '',
    },
    reportSheetTab: {
        code: 'report_sheet_tab',
        type: 'string',
        default: 'April: данные',
    },
    reportSheetTodayHourly: {
        code: 'report_sheet_today_hourly',
        type: 'boolean',
        default: false,
    },
    reportSheetBackfillDays: {
        code: 'report_sheet_backfill_days',
        type: 'number',
        default: 3,
    },
    reportViewUpdatedBy: {
        code: 'report_view_updated_by',
        type: 'string',
        default: '',
    },
    reportViewUpdatedAt: {
        code: 'report_view_updated_at',
        type: 'string',
        default: '',
    },
    // Вид разбора звонка: по умолчанию — прежний вид, всё видно.
    callViewMode: { code: 'call_view_mode', type: 'string', default: 'full' },
    callViewHideScores: {
        code: 'call_view_hide_scores',
        type: 'boolean',
        default: false,
    },
    callViewHideBase: {
        code: 'call_view_hide_base',
        type: 'boolean',
        default: false,
    },
    callViewHideChecklists: {
        code: 'call_view_hide_checklists',
        type: 'boolean',
        default: false,
    },
    callViewRecommendations: {
        code: 'call_view_recommendations',
        type: 'string',
        default: 'all',
    },
    callViewSummaryNumber: {
        code: 'call_view_summary_number',
        type: 'boolean',
        default: true,
    },
    aiAnalyticsEnabled: {
        code: 'ai_analytics_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsAuditEnabled: {
        code: 'ai_analytics_audit_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsAlertsEnabled: {
        code: 'ai_analytics_alerts_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsDigestEnabled: {
        code: 'ai_analytics_digest_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsRopUserIds: {
        code: 'ai_analytics_rop_user_ids',
        type: 'string',
        default: '',
    },
    aiAnalyticsCalendar: {
        code: 'ai_analytics_calendar',
        type: 'string',
        default: '',
    },
    // Решения владельца 07.09.2026 (план §14.5).
    aiAnalyticsSelfViewEnabled: {
        code: 'ai_analytics_self_view_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsDailyPlanEnabled: {
        code: 'ai_analytics_daily_plan_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsDigestAllUserIds: {
        code: 'ai_analytics_digest_all_user_ids',
        type: 'string',
        default: '',
    },
    aiAnalyticsStyleOptOut: {
        code: 'ai_analytics_style_opt_out',
        type: 'string',
        default: '',
    },
    aiAnalyticsPoolOptIn: {
        code: 'ai_analytics_pool_opt_in',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsPoolConsentAt: {
        code: 'ai_analytics_pool_consent_at',
        type: 'string',
        default: '',
    },
    aiAnalyticsExperimentsEnabled: {
        code: 'ai_analytics_experiments_enabled',
        type: 'boolean',
        default: false,
    },
    // Отчёт собственнику (ai/tasks/2026-11-06-owner-period-report.md, §6):
    // выпуск выключен, только месяц, «только считать» включено.
    aiAnalyticsOwnerReportEnabled: {
        code: 'ai_analytics_owner_report_enabled',
        type: 'boolean',
        default: false,
    },
    aiAnalyticsOwnerReportKinds: {
        code: 'ai_analytics_owner_report_kinds',
        type: 'string',
        default: 'month',
    },
    aiAnalyticsOwnerReportUserIds: {
        code: 'ai_analytics_owner_report_user_ids',
        type: 'string',
        default: '',
    },
    aiAnalyticsOwnerReportDiskFolderId: {
        code: 'ai_analytics_owner_report_disk_folder_id',
        type: 'string',
        default: '',
    },
    aiAnalyticsOwnerReportDryRun: {
        code: 'ai_analytics_owner_report_dry_run',
        type: 'boolean',
        default: true,
    },
    // Фаза 2 (план §3.3): решения людей JSON-строкой, дефолт — пусто.
    aiAnalyticsLevels: {
        code: 'ai_analytics_levels',
        type: 'string',
        default: '',
    },
    aiAnalyticsTargets: {
        code: 'ai_analytics_targets',
        type: 'string',
        default: '',
    },
    aiAnalyticsAbsences: {
        code: 'ai_analytics_absences',
        type: 'string',
        default: '',
    },
    aiAnalyticsModelParams: {
        code: 'ai_analytics_model_params',
        type: 'string',
        default: '',
    },
    aiAnalyticsManagerParams: {
        code: 'ai_analytics_manager_params',
        type: 'string',
        default: '',
    },
    aiAnalyticsDefinitions: {
        code: 'ai_analytics_definitions',
        type: 'string',
        default: '',
    },
    aiAnalyticsEvents: {
        code: 'ai_analytics_events',
        type: 'string',
        default: '',
    },
    aiAnalyticsScoring: {
        code: 'ai_analytics_scoring',
        type: 'string',
        default: '',
    },
    aiAnalyticsHypothesis: {
        code: 'ai_analytics_hypothesis',
        type: 'string',
        default: '',
    },
    aiAnalyticsRosterConfirmedAt: {
        code: 'ai_analytics_roster_confirmed_at',
        type: 'string',
        default: '',
    },
};

/** Ключи Фазы 2: добавлены ревизией, шесть ключей решений владельца не тронуты. */
const PHASE_2_KEYS = [
    'aiAnalyticsLevels',
    'aiAnalyticsTargets',
    'aiAnalyticsAbsences',
    'aiAnalyticsModelParams',
    'aiAnalyticsManagerParams',
    'aiAnalyticsDefinitions',
    'aiAnalyticsEvents',
    'aiAnalyticsScoring',
    'aiAnalyticsHypothesis',
    'aiAnalyticsRosterConfirmedAt',
];

/** Ключи решений владельца 07.09.2026 — Фаза 2 их не трогает (план, поток 11). */
const OWNER_DECISION_KEYS = [
    'aiAnalyticsSelfViewEnabled',
    'aiAnalyticsDailyPlanEnabled',
    'aiAnalyticsDigestAllUserIds',
    'aiAnalyticsPoolOptIn',
    'aiAnalyticsPoolConsentAt',
    'aiAnalyticsExperimentsEnabled',
];

const kpiSales: Record<string, PortalAppSettingDescriptor> =
    PORTAL_APP_SETTINGS_SCHEMA[APP];

/** Сервис на in-memory заглушках: без Redis-попаданий, одна строка БД. */
const makeService = (settings: Record<string, unknown> | null) => {
    const record: PortalAppSettingsRecord | null = settings
        ? {
              portalId: 1,
              domain: DOMAIN,
              appCode: APP,
              settings,
              updatedAt: null,
          }
        : null;
    const repository = {
        findByDomain: jest.fn(() => Promise.resolve(record)),
    };
    const client = {
        get: () => Promise.resolve(null),
        set: () => Promise.resolve('OK'),
        del: () => Promise.resolve(1),
    };
    return new PortalAppSettingsService(
        repository as never,
        {} as never,
        { getClient: () => client } as never,
    );
};

describe('PORTAL_APP_SETTINGS_SCHEMA[kpiSales]: ключи AI-аналитики ОП', () => {
    it('все ключи заведены с кодами и типами контракта, лишних нет', () => {
        expect(Object.keys(kpiSales).sort()).toEqual(
            Object.keys(CONTRACT).sort(),
        );
        for (const [key, expected] of Object.entries(CONTRACT)) {
            expect(`${key}:${kpiSales[key]?.code}`).toBe(
                `${key}:${expected.code}`,
            );
            expect(`${key}:${kpiSales[key]?.type}`).toBe(
                `${key}:${expected.type}`,
            );
        }
    });

    it('дефолты выключают всё: флаги false, списки id, календарь и дата согласия пустые', () => {
        const defaults: Record<string, unknown> = getPortalAppDefaults(APP);
        for (const [key, expected] of Object.entries(CONTRACT)) {
            expect(`${key}=${String(defaults[key])}`).toBe(
                `${key}=${String(expected.default)}`,
            );
        }
    });

    it('у каждого ключа русские название и описание; коды уникальны и snake_case', () => {
        const codes = Object.values(kpiSales).map(
            descriptor => descriptor.code,
        );
        expect(new Set(codes).size).toBe(codes.length);
        for (const [key, descriptor] of Object.entries(kpiSales)) {
            expect(`${key}:${descriptor.code}`).toMatch(
                /^[a-zA-Z]+:[a-z][a-z0-9_]*$/,
            );
            expect(`${key}:${descriptor.name.length > 0}`).toBe(`${key}:true`);
            expect(`${key}:${descriptor.description.length > 0}`).toBe(
                `${key}:true`,
            );
        }
    });

    it('resolve отдаёт дефолты, когда на портале ничего не задано', async () => {
        const values = await makeService(null).resolve(DOMAIN, APP);

        expect(values).toEqual(getPortalAppDefaults(APP));
        expect(values.aiAnalyticsEnabled).toBe(false);
        expect(values.aiAnalyticsAuditEnabled).toBe(false);
        expect(values.aiAnalyticsAlertsEnabled).toBe(false);
        expect(values.aiAnalyticsDigestEnabled).toBe(false);
        expect(values.aiAnalyticsRopUserIds).toBe('');
        expect(values.aiAnalyticsCalendar).toBe('');
        expect(values.aiAnalyticsSelfViewEnabled).toBe(false);
        expect(values.aiAnalyticsDailyPlanEnabled).toBe(false);
        expect(values.aiAnalyticsDigestAllUserIds).toBe('');
        expect(values.aiAnalyticsStyleOptOut).toBe('');
        expect(values.aiAnalyticsPoolOptIn).toBe(false);
        expect(values.aiAnalyticsPoolConsentAt).toBe('');
        expect(values.aiAnalyticsExperimentsEnabled).toBe(false);
        expect(values.aiAnalyticsOwnerReportEnabled).toBe(false);
        expect(values.aiAnalyticsOwnerReportKinds).toBe('month');
        expect(values.aiAnalyticsOwnerReportDryRun).toBe(true);
        expect(values.reportViewTabsHidden).toBe('');
        expect(values.reportViewChartsEnabled).toBe(true);
        expect(values.reportViewBadgesMain).toBe('');
    });

    it('resolve перекрывает дефолт сохранённым и держит остальные ключи дефолтными', async () => {
        const stored = {
            ai_analytics_enabled: true,
            ai_analytics_rop_user_ids: '1, 42',
            ai_analytics_digest_all_user_ids: '7',
            ai_analytics_self_view_enabled: true,
        };

        const values = await makeService(stored).resolve(DOMAIN, APP);

        expect(values.aiAnalyticsEnabled).toBe(true);
        expect(values.aiAnalyticsRopUserIds).toBe('1, 42');
        expect(values.aiAnalyticsAuditEnabled).toBe(false);
        expect(values.aiAnalyticsAlertsEnabled).toBe(false);
        expect(values.aiAnalyticsDigestEnabled).toBe(false);
        expect(values.aiAnalyticsCalendar).toBe('');
        expect(values.aiAnalyticsDigestAllUserIds).toBe('7');
        expect(values.aiAnalyticsSelfViewEnabled).toBe(true);
        expect(values.aiAnalyticsPoolOptIn).toBe(false);
        expect(getStoredAppSettingKeys(APP, stored).sort()).toEqual([
            'aiAnalyticsDigestAllUserIds',
            'aiAnalyticsEnabled',
            'aiAnalyticsRopUserIds',
            'aiAnalyticsSelfViewEnabled',
        ]);
    });

    it('десять ключей Фазы 2 объявлены строками с пустым дефолтом', () => {
        const defaults: Record<string, unknown> = getPortalAppDefaults(APP);
        expect(PHASE_2_KEYS.length).toBe(10);
        for (const key of PHASE_2_KEYS) {
            expect(`${key}:${kpiSales[key]?.type}`).toBe(`${key}:string`);
            expect(`${key}=${String(defaults[key])}`).toBe(`${key}=`);
        }
    });

    it('шесть ключей решений владельца не тронуты Фазой 2', async () => {
        const values = await makeService(null).resolve(DOMAIN, APP);
        const asRecord: Record<string, unknown> = values;
        for (const key of OWNER_DECISION_KEYS) {
            expect(`${key}=${String(asRecord[key])}`).toBe(
                `${key}=${String(CONTRACT[key].default)}`,
            );
        }
        expect(kpiSales.aiAnalyticsPoolConsentAt.code).toBe(
            'ai_analytics_pool_consent_at',
        );
    });

    it('ключ Фазы 2 читается как обычная строка и не ломает соседей', async () => {
        const stored = {
            ai_analytics_levels:
                '[{"managerId":447,"level":"senior","since":"2025-03-01"}]',
            ai_analytics_roster_confirmed_at: '2026-09-08',
        };

        const values = await makeService(stored).resolve(DOMAIN, APP);

        expect(values.aiAnalyticsLevels).toContain('"managerId":447');
        expect(values.aiAnalyticsRosterConfirmedAt).toBe('2026-09-08');
        expect(values.aiAnalyticsDefinitions).toBe('');
        expect(getStoredAppSettingKeys(APP, stored).sort()).toEqual([
            'aiAnalyticsLevels',
            'aiAnalyticsRosterConfirmedAt',
        ]);
    });
});
