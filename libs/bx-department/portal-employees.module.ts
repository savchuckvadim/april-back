import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { RedisModule } from 'src/core/redis/redis.module';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { PortalEmployeesService } from './services/portal-employees.service';

/**
 * Сервис «сотрудники портала» без контроллеров: активные сотрудники с
 * должностью и отделами, кэш 10 минут. Его берут приложения (выбор
 * ответственных в «Загрузке данных» kpi-report-sales) и админ-слой
 * {@link PortalEmployeesAdminModule} — роут админки сюда не входит
 * (ai/rules/app-api-surface.md).
 */
@Module({
    imports: [PBXModule, RedisModule, PortalStoreModule],
    providers: [PortalEmployeesService],
    exports: [PortalEmployeesService],
})
export class PortalEmployeesModule {}
