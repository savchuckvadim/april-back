import { Module } from '@nestjs/common';
import { OnecPaymentModule } from '@app/konstructor/modules/onec-exchange';
import { OnecCatalogModule } from '@app/konstructor/modules/onec-catalog';
import { AdminOnecCatalogController } from './controllers/admin-onec-catalog.controller';
import { AdminOnecPaymentsController } from './controllers/admin-onec-payments.controller';
import { AdminOnecPaymentsService } from './services/admin-onec-payments.service';

/**
 * Обмен с 1С в админке: оплаты (разбор, ручная привязка), справочники 1С и
 * соответствия. Ручки живут только здесь (ai/rules/app-api-surface.md):
 * ядро оплат и справочники импортируются без своих ручек и воркера.
 */
@Module({
    imports: [OnecPaymentModule, OnecCatalogModule],
    controllers: [AdminOnecPaymentsController, AdminOnecCatalogController],
    providers: [AdminOnecPaymentsService],
})
export class AdminOnecModule {}
