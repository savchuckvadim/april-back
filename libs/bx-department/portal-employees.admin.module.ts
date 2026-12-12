import { Module } from '@nestjs/common';
import { PortalEmployeesAdminController } from './controllers/portal-employees.admin.controller';
import { PortalEmployeesModule } from './portal-employees.module';

/**
 * Админ-слой «сотрудники портала» (`admin/portal/:portalId/employees`):
 * список для выбора в настройках вместо ввода Bitrix-id цифрами.
 *
 * Отдельный модуль, как {@link VendorSuperUserAdminModule}: роут нужен только
 * админке и не должен попадать в Swagger прикладных приложений
 * (ai/rules/app-api-surface.md). Подключать в приложении админки. Сервис —
 * из {@link PortalEmployeesModule}.
 */
@Module({
    imports: [PortalEmployeesModule],
    controllers: [PortalEmployeesAdminController],
})
export class PortalEmployeesAdminModule {}
