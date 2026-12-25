import { Module } from '@nestjs/common';
import { MarketplaceCoreModule } from '@lib/marketplace-core';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { WidgetSaveService } from './services/widget-save.service';
import { WidgetsViewService } from './services/widgets-view.service';
import { WidgetsController } from './widgets.controller';

/**
 * Админ-роуты виджетов приложения (`admin/widgets`) — только в apps/admin
 * (ai/rules/app-api-surface.md). Действующий каталог — из marketplace-core,
 * хранение значений — настройки вендора (глобальный VendorSettingsModule).
 */
@Module({
    imports: [MarketplaceCoreModule, VendorSettingsModule],
    controllers: [WidgetsController],
    providers: [WidgetsViewService, WidgetSaveService],
})
export class WidgetsAdminModule {}
