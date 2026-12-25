import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { EventSilenceModule } from '@/core';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { QueueModule } from '@/modules/queue/queue.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PbxPresentationSmartModule } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartModule } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { PozvonEntityController } from './controllers/pozvon-entity.controller';
import { PozvonRestartAllController } from './controllers/pozvon-restart-all.controller';
import { POZVON_QUEUES } from './pozvon.const';
import { PozvonEntityProcessor } from './queue/pozvon-entity.processor';
import { PozvonLaneGate } from './queue/pozvon-lane.gate';
import { PozvonRestartAllProcessor } from './queue/pozvon-restart-all.processor';
import { PozvonRescueScheduler } from './rescue/pozvon-rescue.scheduler';
import { PozvonRescueService } from './rescue/pozvon-rescue.service';
import { PozvonIntakeService } from './services/pozvon-intake.service';
import { PozvonLaunchRegistry } from './services/pozvon-launch.registry';
import { PozvonRestartAllService } from './services/pozvon-restart-all.service';
import { PozvonRunService } from './services/pozvon-run.service';
import { PozvonSettingsReader } from './services/pozvon-settings.reader';

/**
 * Прозвон роботом автодозвона (gsr, Бот Манго) — отдельный модуль, не часть
 * холодного обзвона (решение владельца 23.12.2026): свои ручки, своё окно
 * тишины, свои очереди и своя касса портала. Удалить прозвон — удалить эту
 * папку, строку в `event.module.ts`, имя `EVENT_POZVON_ENTITY` в `JobNames`,
 * настройки `xo_start_pozvon_*` и запись каталога хуков `pozvon`.
 *
 * Две ручки:
 *  - `event-sales-hook/pozvon` — запуск из сущности (БП): окно тишины →
 *    очередь окон → касса портала;
 *  - `event-sales-hook/pozvon-restart-all` — вся стадия прозвона и «Дозвон»:
 *    своя очередь, пачка частями под той же кассой.
 *
 * Подстраховка — крон по метке «ОП Прозвон: поставлен в очередь».
 */
@Module({
    imports: [
        EventSilenceModule,
        // Корень Bull и касса портала (QueueLaneService).
        QueueModule,
        // Свои очереди — регистрируются здесь, а не в общем QueueModule:
        // модуль удаляется целиком.
        BullModule.registerQueue(
            { name: POZVON_QUEUES.entity },
            { name: POZVON_QUEUES.restartAll },
        ),
        PBXModule,
        // Смарты «Презентации» и «Звонки по решению»: их открытые элементы
        // прозвон закрывает вместе с работой клиента.
        PbxPresentationSmartModule,
        PbxZprSmartModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        // Список «принято», защита пачки, отметки подстраховки. RedisModule
        // НЕ @Global — без явного импорта приложение не поднимается (прод,
        // 21.12.2026).
        RedisModule,
    ],
    controllers: [PozvonEntityController, PozvonRestartAllController],
    providers: [
        PozvonSettingsReader,
        PozvonRunService,
        PozvonLaunchRegistry,
        PozvonIntakeService,
        PozvonRestartAllService,
        PozvonLaneGate,
        PozvonEntityProcessor,
        PozvonRestartAllProcessor,
        PozvonRescueService,
        PozvonRescueScheduler,
    ],
})
export class PozvonModule {}
