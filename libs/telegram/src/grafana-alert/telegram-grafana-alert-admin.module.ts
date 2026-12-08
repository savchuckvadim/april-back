import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TelegramModule } from '../telegram.module';
import { GrafanaAlertController } from './grafana-alert.controller';
import { GrafanaAlertTokenGuard } from './grafana-alert-token.guard';

/** Ручка тревог Grafana — только для apps/admin (см. ai/rules/app-api-surface.md). */
@Module({
    imports: [ConfigModule, TelegramModule],
    controllers: [GrafanaAlertController],
    providers: [GrafanaAlertTokenGuard],
})
export class TelegramGrafanaAlertAdminModule {}
