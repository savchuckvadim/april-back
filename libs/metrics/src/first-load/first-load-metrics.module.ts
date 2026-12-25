import { Module } from '@nestjs/common';
import { AuthModule } from '@lib/auth';
import { FirstLoadMetricsService } from './first-load-metrics.service';

/**
 * Замеры первой загрузки — сервисная половина, без контроллера
 * (ai/rules/app-api-surface.md). Токен сессии проверяется общим секретом:
 * сессию мог открыть и соседний бэкенд.
 */
@Module({
    imports: [AuthModule.forIssuer()],
    providers: [FirstLoadMetricsService],
    exports: [FirstLoadMetricsService],
})
export class FirstLoadMetricsModule {}
