import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { ReportModule } from '../report';
import { PlansController } from './plans.controller';
import { PlanDaysModule } from './by-day/plan-days.module';
import { PlanNormsController } from './by-day/controllers/plan-norms.controller';
import { PlanDaysController } from './by-day/controllers/plan-days.controller';
import { PlanMirrorScheduler } from './by-day/cron/plan-mirror.scheduler';

/**
 * Планы руководителя (целевые показатели сотрудников).
 *
 * В providers только инфраструктура без bitrix-состояния (конфиг —
 * prisma). Доменные сервисы (user-поля, targets) создаются per-request
 * через `new` (CLAUDE.md про race condition с this.bitrix). ReportModule —
 * ради ReportViewSettingsReader: часть показателей видна порталу только
 * при настройке вида отчёта.
 *
 * Планы по дням (настройка `report_plans_by_day`): сервисы — в
 * PlanDaysModule (без контроллеров, его же импортируют отчёт и
 * AI-аналитика), ручки норм, дней, правок и периода — здесь. Конфиг
 * планов (PlansConfigService) — оттуда же. Крон зеркала месяца — здесь
 * (модуль подключён один раз, в корне приложения).
 */
@Module({
    imports: [PBXModule, RedisModule, ReportModule, PlanDaysModule],
    controllers: [PlansController, PlanNormsController, PlanDaysController],
    providers: [PlanMirrorScheduler],
})
export class PlansModule {}
