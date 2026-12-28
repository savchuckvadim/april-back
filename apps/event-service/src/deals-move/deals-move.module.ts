import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { QueueModule } from '@lib/queue';
import { EventServiceMoveDealStagesProcessor } from './processor/move-deal-stges.processor';
import { MoveDealStagesService } from './services/move-deal-stages';

/** Перенос сервисных сделок по стадиям — по сроку до конца договора. */
@Module({
    imports: [PBXModule, QueueModule],
    providers: [MoveDealStagesService, EventServiceMoveDealStagesProcessor],
})
export class DealsMoveModule {}
