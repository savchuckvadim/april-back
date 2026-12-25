import { getQueueToken } from '@nestjs/bull';
import { DynamicModule, Module } from '@nestjs/common';
import { QueueNames } from '../constants/queue-names.enum';
import { QueueModule } from '../queue.module';
import { OBSERVED_QUEUES } from './queue-metrics.const';
import {
    ObservedQueue,
    QueueJobMetricsService,
} from './queue-job-metrics.service';

export interface QueueMetricsModuleOptions {
    /** Очереди, задачи которых считает это приложение. */
    queues: readonly QueueNames[];
}

/**
 * Метрики очередей приложения: ожидание, время счёта, глубина, брошенные
 * задачи. Подключается один раз в корневом модуле приложения с воркерами и
 * только на его очереди: лишние очереди — лишние ряды Prometheus.
 */
@Module({})
export class QueueMetricsModule {
    static forRoot({ queues }: QueueMetricsModuleOptions): DynamicModule {
        return {
            module: QueueMetricsModule,
            imports: [QueueModule],
            providers: [
                {
                    provide: OBSERVED_QUEUES,
                    useFactory: (...observed: ObservedQueue[]) => observed,
                    inject: queues.map(name => getQueueToken(name)),
                },
                QueueJobMetricsService,
            ],
        };
    }
}
