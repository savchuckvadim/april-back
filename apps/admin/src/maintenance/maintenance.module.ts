import { Module } from '@nestjs/common';
import { OfferLetterModule } from '@lib/portal-lib/konstructor';
import { OfferLettersImportController } from './controllers/offer-letters-import.controller';
import { TimestampsBackfillController } from './controllers/timestamps-backfill.controller';
import { DbTablesController } from './controllers/db-tables.controller';
import { OfferLettersImportService } from './services/offer-letters-import.service';
import { TimestampsBackfillService } from './services/timestamps-backfill.service';
import { DbTablesReadService } from './services/db-tables-read.service';
import { DbCleanupService } from './services/db-cleanup.service';
import { DbTablesRepository } from './repositories/db-tables.repository';

/**
 * Служебные операции над общей с Laravel БД, которые нельзя выразить
 * миграцией (миграции живут в проекте Laravel) и не хочется делать руками.
 * Сюда же — раздел «База данных»: размеры таблиц и очистка мёртвых.
 */
@Module({
    imports: [OfferLetterModule],
    controllers: [
        TimestampsBackfillController,
        OfferLettersImportController,
        DbTablesController,
    ],
    providers: [
        TimestampsBackfillService,
        OfferLettersImportService,
        DbTablesRepository,
        DbTablesReadService,
        DbCleanupService,
    ],
    exports: [TimestampsBackfillService],
})
export class MaintenanceModule {}
