import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalSessionModule } from '@lib/auth';
import { ReportModule } from '../report';
import { BxDepartmentModule } from '@lib/bx-department';
import { PlansController } from './plans.controller';
import { PlanEditAccessService } from './services/plan-edit-access.service';
import { PlanConfigSaveService } from './services/plan-config-save.service';
import { PlanTargetsReadService } from './services/plan-targets-read.service';
import { PlanTargetsSaveService } from './services/plan-targets-save.service';
import { PlanDaysModule } from './by-day/plan-days.module';
import { PlanNormsController } from './by-day/controllers/plan-norms.controller';
import { PlanNormsCommonController } from './by-day/controllers/plan-norms-common.controller';
import { PlanDaysController } from './by-day/controllers/plan-days.controller';
import { PlanMirrorController } from './by-day/controllers/plan-mirror.controller';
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
 * AI-аналитика), ручки норм, дней, правок, периода и «записать зеркало
 * сейчас», воркер и крон зеркала в поля, сохранение старым окном — здесь
 * (модуль подключён один раз, в корне приложения). Право на планы — как
 * фронтовое PLANS_CONFIGURE: суперпользователь или headOf op/cup структуры
 * отделов продаж (BxDepartmentModule — его роуты в приложении уже есть);
 * сессия портала — guard PortalSessionModule. Периметр правок — та же
 * структура (как фронтовой список сотрудников).
 */
@Module({
    imports: [
        PBXModule,
        RedisModule,
        PortalSessionModule,
        ReportModule,
        BxDepartmentModule,
        PlanDaysModule,
    ],
    controllers: [
        PlansController,
        PlanNormsController,
        PlanNormsCommonController,
        PlanDaysController,
        PlanMirrorController,
    ],
    providers: [
        PlanEditAccessService,
        PlanConfigSaveService,
        PlanTargetsReadService,
        PlanTargetsSaveService,
        PlanMirrorScheduler,
        PlanMirrorProcessor,
    ],
})
export class PlansModule {}
