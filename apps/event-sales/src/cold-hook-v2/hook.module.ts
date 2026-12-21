import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { TelegramModule } from '@lib/telegram/telegram.module';
import { HttpModule } from '@nestjs/axios';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { EventSalesHookV2Controller } from './controllers/hook.controller';
import { PozvonController } from './controllers/pozvon.controller';
import { PozvonRunService } from './services/pozvon/pozvon-run.service';
import { PozvonRunLock } from './services/pozvon/pozvon-run.lock';
import { ColdHookSilinceEndpointV2Service } from './services/silence/cold-hook-silince-endpoint.service';
import { ColdHooksHandlerV2Service } from './services/silence/cold-hooks-handler.service';
import { EventSilenceModule } from '@/core';
import { PbxPresentationSmartModule } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartModule } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { UserNameResolver } from '../shared/lead-request/user-name.resolver';
import { QueueModule } from '@/modules/queue/queue.module';
import { ColdHooksV2Processor } from './queue/cold-hooks-v2.processor';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { XoLaunchRegistryModule } from '../shared/xo-dispatch/launch/xo-launch-registry.module';
import { ActiveStaffModule } from '../shared/active-staff/active-staff.module';
import { RedisModule } from '@lib/core/redis/redis.module';

@Module({
    imports: [
        EventSilenceModule,
        // Своя очередь окон холодного старта v2 и касса портала
        // (QueueLaneService): порталы параллельно, окна портала по одному.
        QueueModule,
        // Замок прогона прозвона (PozvonRunLock) держится в Redis.
        // RedisModule НЕ @Global — без явного импорта приложение не
        // поднимается: «can't resolve dependencies of the PozvonRunLock».
        RedisModule,
        PBXModule,
        TelegramModule,
        HttpModule,
        // Резолв смартов для связей клиента (v2, шаг 3).
        PbxPresentationSmartModule,
        PbxZprSmartModule,
        // Настройка названия новой основной сделки (xo_start_*).
        PortalAppSettingsModule,
        // Запуски ХО: «выигрывает первый» и отметка для подстраховки.
        XoLaunchRegistryModule,
        // «Клиент в работе → поставить работающему»: работает ли он.
        ActiveStaffModule,
        // Замок прогона прозвона (PozvonRunLock) держит Redis.
        RedisModule,
    ],
    controllers: [EventSalesHookV2Controller, PozvonController],
    providers: [
        ColdHookSilinceEndpointV2Service,
        ColdHooksHandlerV2Service,
        ColdHooksV2Processor,
        // Имена сотрудников для записей таймлайна (кэш на домен, fail-open).
        UserNameResolver,
        // Прозвон роботом автодозвона: прогон и замок от двойного запуска.
        PozvonRunService,
        PozvonRunLock,
    ],
    // Endpoint-сервис экспортируется для внутренних постановок холодного
    // звонка (реанимация отказников) — минуя HTTP-контроллер.
    exports: [ColdHooksHandlerV2Service, ColdHookSilinceEndpointV2Service],
})
export class ColdHookV2Module {}
