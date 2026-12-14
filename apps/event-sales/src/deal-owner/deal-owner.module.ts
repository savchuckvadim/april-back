import { Module } from '@nestjs/common';
import { PBXModule } from '@lib/pbx';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings/portal-app-settings.module';
import { OpenCardOnceModule } from '../shared/open-card-once';
import { DealOwnerController } from './controllers/deal-owner.controller';
import { DealOwnerUseCase } from './use-cases/deal-owner.use-case';

/**
 * Компания и контакты за ответственным сделки при открытии своей сделки
 * в «Звонках». Модуль приложения: ручка нужна только фрейму отдела продаж
 * (ai/rules/app-api-surface.md).
 */
@Module({
    imports: [PBXModule, OpenCardOnceModule, PortalAppSettingsModule],
    controllers: [DealOwnerController],
    providers: [DealOwnerUseCase],
})
export class DealOwnerModule {}
