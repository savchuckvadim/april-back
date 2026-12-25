import { type MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { FirstLoadMetricsModule } from './first-load-metrics.module';
import { FirstLoadTextBodyMiddleware } from './first-load-text-body.middleware';
import { FirstLoadController } from './first-load.controller';

/**
 * Ручка `POST telemetry/first-load`. Подключается только в корневом модуле
 * приложения, чей фронт шлёт замеры: kpi-report-sales и konstructor. В
 * остальных приложениях её быть не должно (проверяет
 * first-load-surface.spec.ts).
 */
@Module({
    imports: [FirstLoadMetricsModule],
    controllers: [FirstLoadController],
})
export class FirstLoadMetricsHttpModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
        consumer
            .apply(FirstLoadTextBodyMiddleware)
            .forRoutes(FirstLoadController);
    }
}
