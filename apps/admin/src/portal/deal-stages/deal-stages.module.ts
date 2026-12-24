import { Module } from '@nestjs/common';
import { PrismaModule } from '@/core/prisma/prisma.module';
import { PBXModule } from '@lib/pbx/pbx.module';
import { DealStagesService } from './services/deal-stages.service';
import { DealStagesController } from './controllers/deal-stages.controller';

/**
 * Источник живых стадий воронки сделок портала для настроек со стадией
 * (`pick: 'bitrix-deal-stages'`).
 *
 * Почему в админском приложении, а не в сторе настроек: нужен `PBXService`,
 * а стор настроек импортируют прикладные приложения — Битрикс им в DI не
 * нужен (ai/rules/app-api-surface.md). Так же устроен источник полей анкет
 * (`AdminQuestionnairesModule`).
 */
@Module({
    imports: [PrismaModule, PBXModule],
    providers: [DealStagesService],
    controllers: [DealStagesController],
})
export class AdminDealStagesModule {}
