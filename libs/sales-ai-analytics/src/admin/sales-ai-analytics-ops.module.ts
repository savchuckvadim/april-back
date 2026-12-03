/**
 * Сервисный модуль эксплуатации AI-аналитики ОП (план Фазы 3, П5):
 * read-only стор снапшотов, состояние конвейера, ретенция, расход модели,
 * обратная связь, золотой набор и чтение снапшотов Фазы 4 (пул, β,
 * точность прогноза, эффект советов) — БЕЗ контроллеров
 * (ai/rules/app-api-surface.md). Контроллеры подключает
 * `SalesAiAnalyticsAdminModule` только в `apps/admin`.
 *
 * `QueueModule` здесь нужен ради `QueueDispatcherService`: админ-ручки
 * ставят джобы в общую очередь `SALES_KPI_REPORT` (решение владельца В2
 * от 22.09.2026) — тот же Redis, тот же воркер в kpi-report-sales.
 * Модуль без контроллеров, поверхность API приложения не растёт.
 *
 * `PortalAppSettingsModule` — ростер порталов для крона ретенции.
 *
 * ⚠ Крон ретенции (`AiAnalyticsRetentionScheduler`) сюда НЕ включён
 * намеренно: он требует `ScheduleModule.forRoot()` в приложении, а без
 * него `@Cron` молча не срабатывает. Подключать его надо отдельным
 * `SalesAiAnalyticsRetentionCronModule` и только в приложении, где
 * планировщик уже поднят.
 */
import { Module } from '@nestjs/common';
import { AiModule } from '@lib/call-lib';
import { PrismaModule } from '@lib/core/prisma/prisma.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { QueueModule } from '@lib/queue';
import { OwnerReportExportStoreModule } from '../owner-report-export/owner-report-export-store.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { AiAnalyticsAdminSnapshotStore } from './ai-analytics-admin-snapshot.store';
import { AiAnalyticsCostService } from './services/ai-analytics-cost.service';
import { AiAnalyticsEtlStatusService } from './services/ai-analytics-etl-status.service';
import { AiAnalyticsFeedbackSummaryService } from './services/ai-analytics-feedback-summary.service';
import { AiAnalyticsGoldenSetService } from './services/ai-analytics-golden-set.service';
import { AiAnalyticsPhase4StatusService } from './services/ai-analytics-phase4-status.service';
import { AiAnalyticsForecastBreakdownService } from './services/ai-analytics-forecast-breakdown.service';
import { AiAnalyticsPipelineAdminService } from './services/ai-analytics-pipeline-admin.service';
import { AiAnalyticsReanalyzeService } from './services/ai-analytics-reanalyze.service';
import { AiAnalyticsReanalyzeListService } from './services/ai-analytics-reanalyze-list.service';
import { AiAnalyticsFactsCatchupService } from './services/ai-analytics-facts-catchup.service';
import { AiAnalyticsRetentionService } from './services/ai-analytics-retention.service';
import { AiAnalyticsSmartBackfillService } from './services/ai-analytics-smart-backfill.service';
import { AiAnalyticsDealMovementService } from './services/ai-analytics-deal-movement.service';
import { AiAnalyticsDealMovementProbeService } from './services/ai-analytics-deal-movement-probe.service';
import { AiAnalyticsPeriodDigestService } from './services/ai-analytics-period-digest.service';
import { AiOwnerReportExportService } from './services/ai-owner-report-export.service';

@Module({
    imports: [
        PrismaModule,
        AiModule,
        QueueModule,
        PortalAppSettingsModule,
        OwnerReportExportStoreModule,
        // Ход прогона движения сделок пишет event-sales в Redis
        RedisModule,
    ],
    providers: [
        AiAnalyticsAdminSnapshotStore,
        AiAnalyticsPipelineAdminService,
        AiAnalyticsEtlStatusService,
        AiAnalyticsRetentionService,
        AiAnalyticsCostService,
        AiAnalyticsFeedbackSummaryService,
        AiAnalyticsGoldenSetService,
        AiAnalyticsPhase4StatusService,
        AiAnalyticsForecastBreakdownService,
        // Переразбор истории (этап 1B): джоба CALL_REPORT_REANALYZE + статус
        AiAnalyticsReanalyzeService,
        // …и по списку транскрипций: та же джоба + статус по ключу списка
        AiAnalyticsReanalyzeListService,
        AiAnalyticsFactsCatchupService,
        // Дописывание полей карточек из ais без модели: джоба
        // CALL_REPORT_SMART_BACKFILL + статус и число ожидающих
        AiAnalyticsSmartBackfillService,
        // Выгрузка PDF отчёта собственнику: джоба в SALES_KPI_REPORT + Redis
        AiOwnerReportExportService,
        // Движение сделок (этап 7.3): джоба в очередь event-sales + состояние
        AiAnalyticsDealMovementService,
        // …и проверка записи в ленту на одной сделке (пишет в портал)
        AiAnalyticsDealMovementProbeService,
        // Итоги периода по менеджерам (этап 7.4): джоба в очередь
        // event-sales + итоги прогонов из Redis каркаса отчётов РОПу
        AiAnalyticsPeriodDigestService,
    ],
    exports: [
        AiOwnerReportExportService,
        AiAnalyticsAdminSnapshotStore,
        AiAnalyticsPipelineAdminService,
        AiAnalyticsEtlStatusService,
        AiAnalyticsRetentionService,
        AiAnalyticsCostService,
        AiAnalyticsFeedbackSummaryService,
        AiAnalyticsGoldenSetService,
        AiAnalyticsPhase4StatusService,
        AiAnalyticsForecastBreakdownService,
        AiAnalyticsReanalyzeService,
        AiAnalyticsReanalyzeListService,
        AiAnalyticsFactsCatchupService,
        AiAnalyticsSmartBackfillService,
        AiAnalyticsDealMovementService,
        AiAnalyticsDealMovementProbeService,
        AiAnalyticsPeriodDigestService,
    ],
})
export class SalesAiAnalyticsOpsModule {}
