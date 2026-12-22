import { Module } from '@nestjs/common';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalBackgroundLaneService } from './services/portal-background-lane.service';

/**
 * Фоновая полоса портала: один фоновый проход к Битриксу портала за раз
 * (кластерный замок Redis). Нейтральный модуль приложения — его берут и
 * фон дайджеста, и дочитка хранилища по расписанию, без цикла модулей.
 * Контроллеров нет.
 */
@Module({
    imports: [RedisModule],
    providers: [PortalBackgroundLaneService],
    exports: [PortalBackgroundLaneService],
})
export class PortalBackgroundLaneModule {}
