import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { BxDepartmentModule } from '@lib/bx-department';
import { PBXModule } from '@lib/pbx';
import { PbxDuplicateModule } from '@lib/portal-lib/pbx-duplicate/pbx-duplicate.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { RedisModule } from '@/core/redis/redis.module';
import { WsModule } from '@/core/ws/ws.module';
import { QueueModule } from '@/modules/queue';
import { DataImportController } from './data-import.controller';
import { DataImportSessionController } from './data-import-session.controller';
import { DataImportWriteController } from './data-import-write.controller';
import { DataImportSlotGate } from './queue/data-import-slot.gate';
import { DataImportAccessService } from './services/data-import-access.service';
import { DataImportPreflightService } from './services/data-import-preflight.service';
import { DataImportWriteStore } from './session/data-import-write.store';
import { DataImportListUseCase } from './use-cases/data-import-list.use-case';
import { DataImportPreflightUseCase } from './use-cases/data-import-preflight.use-case';
import { DataImportRollbackUseCase } from './use-cases/data-import-rollback.use-case';
import { DataImportWriteStartUseCase } from './use-cases/data-import-write-start.use-case';
import { DataImportRollbackRunner } from './write/data-import-rollback.runner';
import { DataImportWriteRunner } from './write/data-import-write.runner';
import { DataImportDuplicatesRunner } from './duplicates/data-import-duplicates.runner';
import { DataImportQueueProcessor } from './queue/data-import.processor';
import { DataImportNotifier } from './services/data-import.notifier';
import { DataImportSettingsResolver } from './services/data-import-settings.resolver';
import { DataImportSessionStore } from './session/data-import-session.store';
import { DataImportCancelUseCase } from './use-cases/data-import-cancel.use-case';
import { DataImportDuplicatesStartUseCase } from './use-cases/data-import-duplicates-start.use-case';
import { DataImportPreviewUseCase } from './use-cases/data-import-preview.use-case';
import { DataImportSavedPreviewUseCase } from './use-cases/data-import-saved-preview.use-case';
import { DataImportStatusUseCase } from './use-cases/data-import-status.use-case';
import { DataImportTemplateUseCase } from './use-cases/data-import-template.use-case';
import { DataImportUploadUseCase } from './use-cases/data-import-upload.use-case';

/**
 * «Загрузка данных» kpi-sales: шаблон, загрузка файла (предпросмотр +
 * сессия в Redis), проверка дублей с порталом очередью KPI_DATA_IMPORT.
 *
 * Запись (этап 3) и откат — той же очередью: DataImportWriteRunner,
 * DataImportRollbackRunner; места портала — DataImportSlotGate (аренды
 * QueueLaneService с продлением).
 *
 * Провайдеры без bitrix-состояния: Битрикс берётся внутри прогона
 * (BulkDuplicateSearchService → pbx.init). Порядок контроллеров важен:
 * GET data-import/template регистрируется раньше GET data-import/:importId.
 *
 * BxDepartmentModule — ради BxSuperUserService (остановка чужой загрузки);
 * его роуты структуры приложение и так публикует из корневого модуля.
 */
@Module({
    imports: [
        PBXModule,
        PbxDuplicateModule,
        PortalAppSettingsModule,
        PortalSessionModule,
        BxDepartmentModule,
        QueueModule,
        RedisModule,
        WsModule,
    ],
    controllers: [
        DataImportController,
        DataImportWriteController,
        DataImportSessionController,
    ],
    providers: [
        DataImportTemplateUseCase,
        DataImportPreviewUseCase,
        DataImportUploadUseCase,
        DataImportStatusUseCase,
        DataImportDuplicatesStartUseCase,
        DataImportCancelUseCase,
        DataImportSessionStore,
        DataImportSettingsResolver,
        DataImportNotifier,
        DataImportDuplicatesRunner,
        DataImportQueueProcessor,
        DataImportSlotGate,
        DataImportAccessService,
        DataImportWriteStore,
        DataImportWriteStartUseCase,
        DataImportRollbackUseCase,
        DataImportListUseCase,
        DataImportWriteRunner,
        DataImportRollbackRunner,
        DataImportPreflightService,
        DataImportPreflightUseCase,
        DataImportSavedPreviewUseCase,
    ],
})
export class DataImportModule {}
