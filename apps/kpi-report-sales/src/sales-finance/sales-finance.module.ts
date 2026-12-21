import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { WsModule } from '@/core/ws/ws.module';
import { SalesFinanceController } from './sales-finance.controller';
import { SalesFinanceCacheService } from './cache/sales-finance-cache.service';
import { SalesFinanceQueueProcessor } from './queue/sales-finance.processor';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { EventTagTitlesReader } from '../report/services/event-tag-titles.reader';

/**
 * Финансовая аналитика отдела продаж.
 *
 * В providers только инфраструктура (@Injectable без bitrix-состояния):
 * кэш и процессор очереди. Доменные сервисы создаются per-request через
 * `new Svc(bitrix, portal)` внутри use-case'ов — см. CLAUDE.md про
 * race condition c this.bitrix.
 */
@Module({
    // Настройки порталов — ради названий источников продажи (каталог
    // признаков «Звонков»), без bitrix-состояния.
    imports: [PBXModule, QueueModule, WsModule, PortalAppSettingsModule],
    controllers: [SalesFinanceController],
    providers: [
        SalesFinanceCacheService,
        SalesFinanceQueueProcessor,
        EventTagTitlesReader,
    ],
    // Кэш экспортируется для pbx-fields: запись pbx-поля сделки/компании
    // инвалидирует финансовые отчёты домена.
    exports: [SalesFinanceCacheService],
})
export class SalesFinanceModule {}
