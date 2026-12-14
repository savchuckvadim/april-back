import { Module } from '@nestjs/common';
import { KpiDayStoreModule } from '../kpi-day-store.module';
import { KpiDayStoreAdminController } from './kpi-day-store.admin.controller';

/**
 * Админ-ручки хранилища показателей по дням: только контроллер поверх
 * `KpiDayStoreModule` (оба сервиса контроллера он экспортирует). Подключать
 * ТОЛЬКО в apps/admin — иначе роуты admin/kpi-day-store/* утекут в Swagger
 * приложений (ai/rules/app-api-surface.md).
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе (CI так и
 * делает) — админка ставит джобы, а выполняет их только воркер
 * kpi-report-sales. Не выкладывать admin отдельно и не откатывать
 * kpi-report-sales один, пока в очереди kpi-day-store есть джобы:
 * старый воркер их не знает.
 */
@Module({
    imports: [KpiDayStoreModule],
    controllers: [KpiDayStoreAdminController],
})
export class KpiDayStoreAdminModule {}
