import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalSessionModule } from '@lib/auth';
import { ReportModule } from '../report';
import { AiAnalyticsCoreModule } from '../ai-analytics/core/ai-analytics-core.module';
import { PlansController } from './plans.controller';
import { PlanEditAccessService } from './services/plan-edit-access.service';
import { PlanDaysModule } from './by-day/plan-days.module';
import { PlanNormsController } from './by-day/controllers/plan-norms.controller';
import { PlanDaysController } from './by-day/controllers/plan-days.controller';
import { PlanMirrorScheduler } from './by-day/cron/plan-mirror.scheduler';
import { PlanMirrorProcessor } from './by-day/queue/plan-mirror.processor';

/**
 * Планы руководителя (целевые показатели сотрудников).
 *
 * В providers только инфраструктура без bitrix-состояния. Доменные
 * сервисы (user-поля, targets) создаются per-request через `new` (CLAUDE.md
 * про race condition с this.bitrix). ReportModule — ради
 * ReportViewSettingsReader: часть показателей видна порталу только при
 * настройке вида отчёта.
 *
 * Планы по дням (настройка `report_plans_by_day`): сервисы — в
 * PlanDaysModule (без контроллеров, его же импортируют отчёт и
 * AI-аналитика), ручки норм, дней, правок и периода, воркер и крон зеркала
 * в поля — здесь (модуль подключён один раз, в корне приложения). Право на
 * правку — роль из структуры отделов продаж (`RequesterAccessService` ядра
 * AI-аналитики, как у «Настроек отчёта»); сессия портала — guard
 * PortalSessionModule.
 */
@Module({
    imports: [
        PBXModule,
        RedisModule,
        PortalSessionModule,
        ReportModule,
        AiAnalyticsCoreModule,
        PlanDaysModule,
    ],
    controllers: [PlansController, PlanNormsController, PlanDaysController],
    providers: [
        PlanEditAccessService,
        PlanMirrorScheduler,
        PlanMirrorProcessor,
    ],
})
export class PlansModule {}
