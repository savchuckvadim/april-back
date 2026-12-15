import { Module } from '@nestjs/common';
import { QueueModule } from '@/modules/queue/queue.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { DayStoreCheckDispatcher } from './services/day-store-check-dispatcher.service';
import { DayStoreModeReader } from './services/day-store-mode.reader';

/**
 * Постановка сверки хранилища из воркера KPI-отчёта: режим портала и
 * джоба сверки в очередь хранилища. Отдельный маленький модуль: его
 * импортирует ReportModule, а DayStoreModule — ReportModule (настройки
 * вида отчёта для ночной самопроверки), без цикла. Контроллеров нет.
 */
@Module({
    imports: [QueueModule, PortalAppSettingsModule],
    providers: [DayStoreModeReader, DayStoreCheckDispatcher],
    exports: [DayStoreModeReader, DayStoreCheckDispatcher],
})
export class DayStoreCheckDispatchModule {}
