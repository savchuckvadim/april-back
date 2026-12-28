import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { QueueModule } from '@lib/queue';
import { CallEventController } from './controllers/call-event.controller';
import { CallEventQueueService } from './queue/call-event-queue.service';
import { CallEventProcessor } from './queue/call-event.processor';
import { CallEventUseCase } from './use-cases/call-event.use-case';

/**
 * Обработка отчёта менеджера отдела сервиса.
 *
 * Провайдеры — только вход, очередь и сценарий. Всё, что работает с
 * порталом, создаётся внутри сценария рядом с инстансом Битрикса: общий на
 * всех сервис перемешал бы команды разных порталов.
 */
@Module({
    imports: [PBXModule, QueueModule],
    controllers: [CallEventController],
    providers: [CallEventUseCase, CallEventQueueService, CallEventProcessor],
})
export class CallEventModule {}
