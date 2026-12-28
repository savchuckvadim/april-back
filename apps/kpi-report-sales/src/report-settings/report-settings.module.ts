import { Module } from '@nestjs/common';
import { PortalViewReaderModule } from '../portal-view/portal-view-reader.module';
import { ReportSettingsController } from './report-settings.controller';
import { UiSettingsController } from './ui-settings.controller';
import { ReportSettingsService } from './report-settings.service';
import { SavedFilterReader } from './saved-filter.reader';

/** Фильтры KPI-отчёта (замена legacy online API, PrismaModule — @Global). */
@Module({
    imports: [PortalViewReaderModule],
    controllers: [ReportSettingsController, UiSettingsController],
    providers: [ReportSettingsService, SavedFilterReader],
    exports: [ReportSettingsService],
})
export class ReportSettingsModule {}
