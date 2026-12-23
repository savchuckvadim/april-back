import { Module } from '@nestjs/common';
import { KpiTaskStoreModule } from '../kpi-task-store.module';
import { KpiTaskStoreAdminController } from './kpi-task-store.admin.controller';

/**
 * Админ-ручки хранилища задач группы обзвона: только контроллер поверх
 * `KpiTaskStoreModule` (оба сервиса контроллера он экспортирует).
 * Подключать ТОЛЬКО в apps/admin — иначе роуты admin/kpi-task-store/*
 * утекут в Swagger приложений (ai/rules/app-api-surface.md).
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе —
 * админка ставит джобы в очередь kpi-task-store, выполняет их только
 * воркер kpi-report-sales. Не выкладывать admin отдельно и не откатывать
 * kpi-report-sales один, пока в очереди kpi-task-store есть джобы.
 */
@Module({
    imports: [KpiTaskStoreModule],
    controllers: [KpiTaskStoreAdminController],
})
export class KpiTaskStoreAdminModule {}
