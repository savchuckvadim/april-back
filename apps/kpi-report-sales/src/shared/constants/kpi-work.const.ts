/**
 * Фоновая работа kpi-report-sales — кроны и обработчики очередей: источник
 * для журнала («Медленный вызов Bitrix … (cron:…)», журнал сбоев) и
 * описание по-русски для тревог («Где: kpi-report-sales · Крон: …»).
 *
 * Зачем (план 22.12.2026, шаг 8; задача 9, пункт 3): без подписи работа
 * приложения в журнале — «background (unmarked)», и на вопрос «кто съел
 * окно лимита Воронежа» отвечал только код. Подписывает `@KpiCallSource`.
 *
 * Отчёт, звонки, эфир и дайджест подписаны в своих обработчиках
 * (`runAsAwaitedCallSource` — их ждёт человек), обновление готовой копии
 * дайджеста — своими константами (digest-refresh.const); здесь их нет.
 */
export interface KpiWork {
    /** `cron:…` или `queue:…` — по нему находится точка входа в коде. */
    readonly source: string;
    /** Что за работа — по-русски, для людей. */
    readonly operation: string;
}

export const KPI_WORK = {
    // ---- Кроны ----
    callReviewsDigest: {
        source: 'cron:kpi-ai-call-reviews-digest',
        operation: 'Крон: сводка отзывов о разборах звонков',
    },
    aiAudit: {
        source: 'cron:kpi-ai-analytics-audit',
        operation: 'Крон: месячный аудит данных AI-аналитики',
    },
    aiOverviewPrewarm: {
        source: 'cron:kpi-ai-overview-prewarm',
        operation: 'Крон: прогрев AI-обзора',
    },
    aiPushAgenda: {
        source: 'cron:kpi-ai-push-agenda',
        operation: 'Крон: повестка руководителям (AI-аналитика)',
    },
    aiPushDigest: {
        source: 'cron:kpi-ai-push-digest',
        operation: 'Крон: утренний AI-разбор и сводный дайджест',
    },
    aiSnapshotNightly: {
        source: 'cron:kpi-ai-snapshot-nightly',
        operation: 'Крон: ночной конвейер AI-аналитики',
    },
    aiSnapshotWeekly: {
        source: 'cron:kpi-ai-snapshot-weekly',
        operation: 'Крон: недельный конвейер AI-аналитики',
    },
    aiSnapshotMonthly: {
        source: 'cron:kpi-ai-snapshot-monthly',
        operation: 'Крон: месячный конвейер AI-аналитики',
    },
    aiSnapshotPlans: {
        source: 'cron:kpi-ai-snapshot-plans',
        operation: 'Крон: снимок планов AI-аналитики',
    },
    ownerReportRelease: {
        source: 'cron:kpi-ai-owner-report',
        operation: 'Крон: выпуск отчёта собственнику',
    },
    dayStoreNightly: {
        source: 'cron:kpi-day-store-nightly',
        operation: 'Крон: ночная задача хранилища KPI',
    },
    dayStoreTopUp: {
        source: 'cron:kpi-day-store-top-up',
        operation: 'Крон: дочитка хранилища KPI по расписанию',
    },
    taskStoreTick: {
        source: 'cron:kpi-task-store',
        operation: 'Крон: расписание хранилища задач',
    },
    kpiSheetHourly: {
        source: 'cron:kpi-sheet-hourly',
        operation: 'Крон: запись KPI в Google-таблицу',
    },
    kpiSheetOverdue: {
        source: 'cron:kpi-sheet-overdue',
        operation: 'Крон: снимок «Просрочено» для Google-таблицы',
    },
    planMirrorNightly: {
        source: 'cron:kpi-plan-mirror',
        operation: 'Крон: ночное зеркало планов по дням',
    },
    shareLinkDue: {
        source: 'cron:kpi-share-link-refresh',
        operation: 'Крон: обновление публичных ссылок',
    },

    // ---- Очереди ----
    aiOverview: {
        source: 'queue:kpi-ai-overview',
        operation: 'Очередь: AI-обзор менеджеров',
    },
    aiBrief: {
        source: 'queue:kpi-ai-brief',
        operation: 'Очередь: AI-резюме периода',
    },
    aiOwnerReport: {
        source: 'queue:kpi-ai-owner-report',
        operation: 'Очередь: отчёт собственнику',
    },
    aiOwnerReportDelivery: {
        source: 'queue:kpi-ai-owner-report-delivery',
        operation: 'Очередь: выпуск отчёта собственнику',
    },
    aiOwnerReportExport: {
        source: 'queue:kpi-ai-owner-report-export',
        operation: 'Очередь: PDF отчёта собственнику',
    },
    aiDossier: {
        source: 'queue:kpi-ai-dossier',
        operation: 'Очередь: досье менеджера',
    },
    aiPush: {
        source: 'queue:kpi-ai-push',
        operation: 'Очередь: рассылка AI-аналитики',
    },
    aiSnapshot: {
        source: 'queue:kpi-ai-snapshot',
        operation: 'Очередь: снапшот AI-аналитики',
    },
    dataImportDuplicates: {
        source: 'queue:kpi-data-import-duplicates',
        operation: 'Очередь: загрузка данных — проверка дублей',
    },
    dataImportWrite: {
        source: 'queue:kpi-data-import-write',
        operation: 'Очередь: загрузка данных — запись',
    },
    dataImportRollback: {
        source: 'queue:kpi-data-import-rollback',
        operation: 'Очередь: загрузка данных — откат',
    },
    dayStore: {
        source: 'queue:kpi-day-store',
        operation: 'Очередь: хранилище KPI по дням',
    },
    taskStore: {
        source: 'queue:kpi-task-store',
        operation: 'Очередь: хранилище задач',
    },
    kpiSheet: {
        source: 'queue:kpi-google-sheet',
        operation: 'Очередь: запись KPI в Google-таблицу',
    },
    planMirror: {
        source: 'queue:kpi-plan-mirror',
        operation: 'Очередь: зеркало планов по дням',
    },
    salesFinanceClosed: {
        source: 'queue:kpi-sales-finance-closed',
        operation: 'Очередь: закрытые продажи',
    },
    salesFinanceHot: {
        source: 'queue:kpi-sales-finance-hot',
        operation: 'Очередь: горячие клиенты',
    },
    shareLinkRefresh: {
        source: 'queue:kpi-share-link-refresh',
        operation: 'Очередь: снимок публичной ссылки',
    },
    userReport: {
        source: 'queue:kpi-sales-user-report',
        operation: 'Очередь: личный отчёт менеджера',
    },
} as const satisfies Record<string, KpiWork>;
