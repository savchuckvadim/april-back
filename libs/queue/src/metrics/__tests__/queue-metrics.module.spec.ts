import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { getQueueToken } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { QueueNames } from '../../constants/queue-names.enum';
import { QueueModule } from '../../queue.module';
import { QueueMetricsModule } from '../queue-metrics.module';

const watched = new EventEmitter();
const foreign = new EventEmitter();

const QUEUES = [
    { provide: getQueueToken(QueueNames.KPI_DAY_STORE), useValue: watched },
    { provide: getQueueToken(QueueNames.KPI_DATA_IMPORT), useValue: foreign },
];

/** Общий модуль очередей без Redis. */
@Module({ providers: QUEUES, exports: QUEUES.map(({ provide }) => provide) })
class FakeQueueModule {}

describe('QueueMetricsModule.forRoot', () => {
    it('собирается в DI и слушает только названные очереди', async () => {
        const module = QueueMetricsModule.forRoot({
            queues: [QueueNames.KPI_DAY_STORE],
        });
        // Ручек у модуля нет — в Swagger приложения ничего не добавит.
        expect(module.controllers).toBeUndefined();

        const moduleRef = await Test.createTestingModule({ imports: [module] })
            .overrideModule(QueueModule)
            .useModule(FakeQueueModule)
            .compile();
        await moduleRef.init();

        expect(watched.eventNames().sort()).toEqual([
            'active',
            'completed',
            'failed',
            'stalled',
        ]);
        expect(foreign.eventNames()).toEqual([]);
        await moduleRef.close();
    });
});
