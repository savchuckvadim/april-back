import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ReadinessService } from './readiness/readiness.service';

/**
 * Переиспользуемый модуль проверки живости и готовности приложения.
 * Подключается в корневом модуле каждого app монорепо.
 * База и Redis для готовности берутся «по возможности» (ReadinessService), поэтому
 * модуль не добавляет приложениям обязательных зависимостей.
 */
@Module({
    controllers: [HealthController],
    providers: [ReadinessService],
})
export class HealthModule {}
