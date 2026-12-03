import { CallReportRetestUseCase } from './use-cases/call-report-retest.use-case';
import { CallReportReanalyzeUseCase } from './use-cases/call-report-reanalyze.use-case';
import { CallFactsCatchupService } from './services/call-facts-catchup.service';
import { CallReportFactsCatchupStatusService } from './services/call-report-facts-catchup-status.service';
import { CallReportFactsCatchupUseCase } from './use-cases/call-report-facts-catchup.use-case';
import { CallReportFactsCatchupScheduler } from './cron/call-report-facts-catchup.scheduler';
import { CallAnalysisRerunService } from './services/call-analysis-rerun.service';
import { CallReportReanalysisReportService } from './services/call-report-reanalysis-report.service';
import { CallReportSmartBackfillStatusService } from './services/call-report-smart-backfill-status.service';
import { CallReportSmartBackfillUseCase } from './use-cases/call-report-smart-backfill.use-case';
import { CallReportSmartBackfillScheduler } from './cron/call-report-smart-backfill.scheduler';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PBXModule } from '@lib/pbx/pbx.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { QueueModule } from '@lib/queue/queue.module';
import {
    TranscriptionModule,
    TranscriptionProviderModule,
    TranscriptionSpendModule,
    YandexSubmissionModule,
    AiModule,
    CallPageLinkModule,
    CallReportAnalyticsModule,
    CallReportSmartModule,
    CallTypeRegistryModule,
    KnowledgeMaterialsModule,
} from '@lib/call-lib';
import { CallReportWeeklyModule } from '@lib/call-lib/call-report/weekly-report/call-report-weekly.module';
import { AiRagModule } from '@lib/ai-rag';
import { LlmGatewayModule } from '@lib/llm-gateway';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { BxDepartmentModule } from 'libs/bx-department';
import { AgentGateModule } from '../agent-gate/agent-gate.module';
import { CallReportController } from './controllers/call-report.controller';
import { CallClassifyInstructionService } from './services/call-classify-instruction.service';
import { CallClassifyStepService } from './services/call-classify-step.service';
import { CallContextBuilderService } from './services/call-context-builder.service';
import { CallDeepAnalysisService } from './services/call-deep-analysis.service';
import { CallFocusAnalysisService } from './services/call-focus-analysis.service';
import { LongCallInputService } from './long-call/long-call-input.service';
import { ConversationSourceService } from './conversation/conversation-source.service';
import { ConversationAnalysisService } from './conversation/conversation-analysis.service';
import { ConversationEarlyCardService } from './conversation/conversation-early-card.service';
import { ConversationRecordSourceService } from './conversation/conversation-record-source.service';
import { SpeakerLabelsService } from './speaker-labels/speaker-labels.service';
import { SpeakerLabelsManagerNameService } from './speaker-labels/speaker-labels-manager-name.service';
import { UserNameResolver } from '../shared/lead-request/user-name.resolver';
import { MethodologyModule } from '@lib/call-lib/call-report/methodology';
import { CallReportSettingsService } from './services/call-report-settings.service';
import { CallRevisionService } from './services/call-revision.service';
import { CallComplianceReviewService } from './services/call-compliance-review.service';
import { CallRefusalAuditService } from './services/call-refusal-audit.service';
import { PresentationAuditService } from './services/presentation-audit.service';
import { PresentationPlanFactService } from './services/presentation-plan-fact.service';
import { CallTypeStatsService } from './services/call-type-stats.service';
import { CallReportListLinkService } from './services/call-report-list-link.service';
import { CallReportAlertService } from './services/call-report-alert.service';
import { CallReportAnalyzeUseCase } from './use-cases/call-report-analyze.use-case';
import { CallReportPipelineUseCase } from './use-cases/call-report-pipeline.use-case';
import { CallReportScanUseCase } from './use-cases/call-report-scan.use-case';
import { CallReportProcessor } from './queue/call-report.processor';
import { CallReportDomainRosterService } from './cron/call-report-domain-roster.service';
import { CallReportScheduler } from './cron/call-report.scheduler';
import { CallReportCatchUpScheduler } from './cron/call-report-catch-up.scheduler';
import { CallAnalysisRepairScheduler } from './cron/call-analysis-repair.scheduler';
import { TranscriptionBudgetAlertScheduler } from './cron/transcription-budget-alert.scheduler';
import { TranscriptionBudgetAlertUseCase } from './use-cases/transcription-budget-alert.use-case';
import { CallAnalysisRepairStore } from './services/call-analysis-repair.store';
import { MethodologyPreviewStore } from '@lib/call-lib/call-report/methodology';
import { MethodologyPreviewProcessor } from './queue/methodology-preview.processor';
import { MethodologyPreviewUseCase } from './use-cases/methodology-preview.use-case';
import { AnalysisPreviewStore } from '@lib/call-lib/call-report/analysis-preview';
import { CallOperationStore } from '@lib/call-lib/call-report/call-catch-up';
import { AnalysisPreviewProcessor } from './queue/analysis-preview.processor';
import { AnalysisPreviewUseCase } from './use-cases/analysis-preview.use-case';
import { CallCatchUpProcessor } from './queue/call-catch-up.processor';
import { CallCatchUpUseCase } from './use-cases/call-catch-up.use-case';
import { CallRetranscribeProcessor } from './queue/call-retranscribe.processor';
import { CallRetranscribeUseCase } from './use-cases/call-retranscribe.use-case';
import { CallScanSettingsService } from './scan/call-scan-settings.service';
import { CallReconciliationService } from './services/call-reconciliation.service';
import { CallSilenceAlertService } from './scan/call-silence-alert.service';
import { PortalWorkingHoursService } from '../shared/working-hours/portal-working-hours.service';
import { CallAnalysisRepairUseCase } from './use-cases/call-analysis-repair.use-case';
import { CallPageLinksRepairStore } from './services/call-page-links-repair.store';
import { CallPageLinksRepairUseCase } from './use-cases/call-page-links-repair.use-case';
import { CallReportWeeklyScheduler } from './cron/call-report-weekly.scheduler';
import { CallRevisionScheduler } from './cron/call-revision.scheduler';
import { PresentationAuditScheduler } from './cron/presentation-audit.scheduler';

/**
 * AI-отчётность по звонкам (внутренний контур):
 * cron-сканер voximplant → очередь CALL_REPORT → транскрибация
 * (Yandex/Vibecode по длительности) → GigaChat RAG → персист в
 * transcriptions/ais → резюме в таймлайн сделки.
 *
 * Смарт-подсистема (конфиг/installer/resolver/writer) — переиспользуемый
 * CallReportSmartModule из @lib/call-lib: этот app даёт контроллер
 * /call-report/install-smart, admin — свой /admin/pbx/smarts/install-aicall.
 */
@Module({
    imports: [
        ConfigModule,
        PBXModule,
        RedisModule,
        QueueModule,
        TranscriptionModule,
        TranscriptionProviderModule,
        // Расход на распознавание — для оповещения о месячном лимите Яндекса
        TranscriptionSpendModule,
        // Страж записей-заглушек портала: сканер не берёт звонок, у которого
        // заглушек набралось на лимит; конвейер не принимает заглушку за текст
        YandexSubmissionModule,
        AiModule,
        AiRagModule,
        // Шлюз структурных LLM-вызовов: VibeCode + запасной OpenAI-совместимый
        // endpoint, предохранитель (план устойчивости к провайдерам 28.10.2026)
        LlmGatewayModule,
        CallReportSmartModule,
        // Недельный Excel-отчёт: всё, что не помещается в карточку смарта
        CallReportWeeklyModule,
        // Отчёты по накопленной аналитике: /call-report/analytics/*
        // (переносимый модуль, см. его README)
        CallReportAnalyticsModule,
        // Реестр типов звонков (встроенные + общие/клиентские из базы знаний)
        CallTypeRegistryModule,
        // Материалы базы знаний по ролям (скрипт, регламент, факты,
        // плейбуки, эталоны) — Фаза 2 rag-driven-analysis-plan.md
        KnowledgeMaterialsModule,
        // Методики продаж как конфиг: реестр действующей методики портала
        // (настройка AI → таблица ai_methodologies → встроенный polyansky)
        MethodologyModule,
        // Фильтр сканера «только менеджеры отдела продаж»
        BxDepartmentModule,
        // Настройки AI на портал: пороги, модели и расписание берутся из БД,
        // а незаданные значения падают в глобальные env (см.
        // CallReportSettingsService)
        PortalStoreModule,
        // App-настройки event-sales: withCheckPresentation («5К и хвост»)
        // ужесточает разбор презентационных звонков
        PortalAppSettingsModule,
        // Запись глубокого разбора (ais + смарт + таймлайн) —
        // AgentAnalysisIntakeService. Внешнего агента больше нет: разбор
        // считает CallDeepAnalysisService здесь же, а приём переиспользуем.
        AgentGateModule,
        // Адрес сайта страниц разбора — для починки старых ссылок в ленте
        CallPageLinkModule,
    ],
    controllers: [CallReportController],
    providers: [
        CallClassifyInstructionService,
        CallClassifyStepService,
        CallContextBuilderService,
        CallDeepAnalysisService,
        CallFocusAnalysisService,
        // Длинный разговор по частям: конспекты частей + сводка вместо полной
        // расшифровки. Подключение к разбору — следующий этап, режим в
        // настройках вендора (CALL_LONG_PARTS_MODE) выключен по умолчанию.
        LongCallInputService,
        // Несколько записей — один разговор: источник разбора (одиночная
        // запись или склейка). Режим в настройках вендора
        // (CALL_CONVERSATION_MODE) выключен по умолчанию.
        ConversationSourceService,
        // Первичный разбор разговора из нескольких записей: ранняя запись /
        // главная / одиночная, пометка ранних записей, замена разбора главной
        ConversationAnalysisService,
        // След в Битриксе у ранних записей разговора (запись в таймлайн их
        // карточки, дело звонка — к карточке главной)
        ConversationEarlyCardService,
        // Разговор по записи разбора: дописывание карточек без модели
        ConversationRecordSourceService,
        // Разметка говорящих («Менеджер» / «Клиент») перед разбором —
        // настройка портала speakerLabelsEnabled, по умолчанию выключена
        SpeakerLabelsService,
        // Подсказка разметке — имя менеджера звонка из общего кэша имён
        // сотрудников (UserNameResolver на AppCache; AppCacheServiceModule —
        // @Global в корне event-sales)
        SpeakerLabelsManagerNameService,
        UserNameResolver,
        CallReportSettingsService,
        CallRevisionService,
        // Проверка по документам компании (Фаза 3 rag-driven-analysis-plan)
        CallComplianceReviewService,
        CallReportAnalyzeUseCase,
        CallReportPipelineUseCase,
        // Повторный фокус-разбор звонка — общий шаг test-retest и переразбора
        CallAnalysisRerunService,
        // Test-retest оценщика (Фаза 3 AI-аналитики, П7): джоба CALL_REPORT_RETEST
        CallReportRetestUseCase,
        // Переразбор истории текущей версией (этап 1B): джоба
        // CALL_REPORT_REANALYZE, статус и отчёт согласия версий в ais
        CallReportReanalysisReportService,
        CallReportReanalyzeUseCase,
        // Догон фактов v3.1 в старых разборах одним коротким вызовом
        // модели (этап B4): джоба CALL_REPORT_FACTS_CATCHUP, статус в ais
        CallFactsCatchupService,
        CallReportFactsCatchupStatusService,
        CallReportFactsCatchupUseCase,
        CallReportFactsCatchupScheduler,
        // Дописывание полей карточек из ais без модели: джоба
        // CALL_REPORT_SMART_BACKFILL (кнопка в админке) и ночной крон
        // режима pending (in_report = false)
        CallReportSmartBackfillStatusService,
        CallReportSmartBackfillUseCase,
        CallReportSmartBackfillScheduler,
        // Проверка черновика методики на одном звонке (кнопка в форме
        // методики): джоба CALL_REPORT_METHODOLOGY_PREVIEW, итог в Redis
        MethodologyPreviewStore,
        MethodologyPreviewUseCase,
        MethodologyPreviewProcessor,
        // Проверка разбора на одном звонке без записи (задание с цитатами
        // focus-v3.4): джоба CALL_REPORT_ANALYSIS_PREVIEW, итог в Redis
        AnalysisPreviewStore,
        AnalysisPreviewUseCase,
        AnalysisPreviewProcessor,
        // Настройки сканера звонков (вендорные): звонки из карточки клиента и
        // выдержка после конца звонка
        CallScanSettingsService,
        // Сверка звонков телефонии с нашей базой — итог режима подсчёта догона
        CallReconciliationService,
        // Тревога «несколько часов нет новых звонков» (рабочее время по календарю портала)
        PortalWorkingHoursService,
        CallSilenceAlertService,
        CallReportScanUseCase,
        // Догон звонков за период и повторное распознавание из админки:
        // джобы CALL_REPORT_CATCH_UP / CALL_REPORT_RETRANSCRIBE, ход и итог в Redis
        CallOperationStore,
        CallCatchUpUseCase,
        CallCatchUpProcessor,
        CallRetranscribeUseCase,
        CallRetranscribeProcessor,
        CallReportProcessor,
        CallReportDomainRosterService,
        CallReportScheduler,
        CallReportCatchUpScheduler,
        // Догон разборов: что не собралось из-за сбоя поставщика модели,
        // переделывается, когда он снова отвечает (ежечасно, :41)
        CallAnalysisRepairStore,
        CallAnalysisRepairUseCase,
        // Разовая починка ссылок на страницу разбора (16–17.11.2026) —
        // идёт тем же ежечасным проходом, понемногу на портал
        CallPageLinksRepairStore,
        CallPageLinksRepairUseCase,
        CallAnalysisRepairScheduler,
        TranscriptionBudgetAlertUseCase,
        TranscriptionBudgetAlertScheduler,
        // Недельный Excel-отчёт получателям (пятница 19:00 МСК)
        CallReportWeeklyScheduler,
        // Ночной ревизор (Фаза 3): свод по сущностям в 23:30 МСК
        CallRevisionScheduler,
        // Сверка по презентациям (Фаза 4): отчёт менеджера vs разбор, 08:00 МСК
        PresentationAuditService,
        PresentationAuditScheduler,
        // План-факт: запланированные презентации КПИ vs звонки-презентации
        PresentationPlanFactService,
        // Сверка причины отказа: финал отказа сделки vs поля причины в
        // карточке и записях отчётности (без вызовов модели)
        CallRefusalAuditService,
        // Статистика типов звонков — калибровка классификатора по ais
        CallTypeStatsService,
        // Привязка звонка к записям ОП KPI / ОП История — кодом, без LLM
        CallReportListLinkService,
        // Алерт РОПу в день звонка (риск-флаг / срочный коучинг) — Фаза 1a
        // плана AI-аналитики ОП; настройки kpiSales через PortalAppSettingsModule
        CallReportAlertService,
    ],
})
export class CallReportModule {}
