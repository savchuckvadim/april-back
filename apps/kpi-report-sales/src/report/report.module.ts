import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { WsModule } from '@/core/ws/ws.module';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { DayStoreCheckDispatchModule } from '../day-store/day-store-check-dispatch.module';
import { DayStoreReportSourceModule } from '../day-store/day-store-report-source.module';
import { KpiReportController } from './controllers/kpi-report.controller';
import { SalesKpiReportQueueProcessor } from './queue/kpi-report.processor';

import { ReportRecountMarkService } from './cache/report-recount-mark.service';
import { ReportResultCacheService } from './cache/report-result-cache.service';
import { ReportJobScheduler } from './services/report-job.scheduler';
import { ReportViewSettingsReader } from './services/report-view-settings.reader';
import { EventTagTitlesReader } from './services/event-tag-titles.reader';
import { KpiReportQueueService } from './services/kpi-report-queue.service';
import { ReportPlansAttacher } from './services/report-plans.attacher';
import { ReportWaitersStore } from './services/report-waiters.store';
import { ReportWaitersNotifier } from './services/report-waiters.notifier';
import { PlanDaysModule } from '../plans/by-day/plan-days.module';
import { KpiTaskStoreSourceModule } from '../task-store/source';

/**
 * KPI-отчёт отдела продаж (тег Swagger «Sales Report»): расчёт показателей
 * по сотрудникам и статистика звонков.
 *
 * Режим queue — «кэш-синхронно + очередь при промахе» (ai/rules/
 * heavy-endpoint-queue.md): конверт результата в AppCache, compute в
 * SalesKpiReportQueueProcessor, доставка WS + поллинг. Легаси sync-режим —
 * расчёт в HTTP-запросе (до перевода фронта).
 *
 * Use-case'ы (ReportKpiUseCase, CallingStatisticUseCase) создаются
 * per-domain через `new` внутри контроллера/процессора — см. CLAUDE.md
 * про race condition c this.bitrix. В providers — только @Injectable
 * без bitrix-состояния. `ReportViewSettingsReader` — настройки вида отчёта
 * портала, меняющие состав колонок («К исполнению», звонки по решению
 * отдельно); PortalAppSettingsModule — только сервис, без роутов.
 */
@Module({
    // DayStoreCheckDispatchModule — постановка сверки отчёта с хранилищем
    // показателей по дням из воркера; DayStoreReportSourceModule — числа
    // отчёта и статистики звонков из хранилища в режиме `on` (контроллеров
    // у обоих нет).
    imports: [
        PBXModule,
        QueueModule,
        WsModule,
        // Отметка «идёт пересчёт» и сокеты, ждущие ключ (Redis) —
        // «Пересчитать» без двойного расчёта, «готово» всем вкладкам.
        RedisModule,
        PortalAppSettingsModule,
        DayStoreCheckDispatchModule,
        DayStoreReportSourceModule,
        // Планы по дням: готовые планы периода в ответе отчёта (сервисы без
        // контроллеров; ReportModule не импортирует — цикла нет).
        PlanDaysModule,
        // «Просрочено (задачи)» из хранилища задач по режиму портала (порт
        // без контроллеров; цикла нет — он не импортирует отчёт).
        KpiTaskStoreSourceModule,
    ],
    controllers: [KpiReportController],
    providers: [
        SalesKpiReportQueueProcessor,
        KpiReportQueueService,
        ReportJobScheduler,
        ReportRecountMarkService,
        ReportResultCacheService,
        EventTagTitlesReader,
        ReportViewSettingsReader,
        ReportPlansAttacher,
        ReportWaitersStore,
        ReportWaitersNotifier,
    ],
    exports: [
        ReportResultCacheService,
        // «Пересчитать» без двойного расчёта — и у дневного дайджеста.
        ReportJobScheduler,
        ReportRecountMarkService,
        // «Готово» всем вкладкам — и у дневного дайджеста.
        ReportWaitersNotifier,
        ReportViewSettingsReader,
        EventTagTitlesReader,
    ],
})
export class ReportModule {}
