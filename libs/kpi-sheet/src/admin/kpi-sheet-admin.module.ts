import { Module } from '@nestjs/common';
import { KpiSheetModule } from '../kpi-sheet.module';
import { KpiSheetAdminController } from './kpi-sheet.admin.controller';

/**
 * Админ-ручки записи в Google-таблицу: только контроллер поверх
 * `KpiSheetModule` (все три сервиса контроллера он экспортирует).
 * Подключать ТОЛЬКО в apps/admin — иначе роуты admin/kpi-sheet/* утекут в
 * Swagger приложений (ai/rules/app-api-surface.md).
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе —
 * админка ставит джобы в новую очередь kpi-google-sheet, выполняет их
 * только воркер kpi-report-sales.
 */
@Module({
    imports: [KpiSheetModule],
    controllers: [KpiSheetAdminController],
})
export class KpiSheetAdminModule {}
