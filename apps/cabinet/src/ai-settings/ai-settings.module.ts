import { Module } from '@nestjs/common';
import { AiRagCoreModule } from '@lib/ai-rag';
import { CabinetModule } from '@lib/cabinet';
import { CallTypeRegistryModule } from '@lib/call-lib';
import { AiSettingsController } from './controllers/ai-settings.controller';
import { AiSettingsService } from './services/ai-settings.service';

/**
 * Кабинет клиента: управление своими AI-материалами (клиентский слой
 * базы знаний, типы звонков). См. AiSettingsController.
 *
 * CabinetModule — доступ кабинета (гард и контекст) и порталы владельца;
 * AiRagCoreModule — сервисы базы знаний БЕЗ публичных /ai-rag/* роутов
 * (клиент не должен писать в общую базу); CallTypeRegistryModule — итоговый
 * реестр типов.
 */
@Module({
    imports: [CabinetModule, AiRagCoreModule, CallTypeRegistryModule],
    controllers: [AiSettingsController],
    providers: [AiSettingsService],
})
export class AiSettingsModule {}
