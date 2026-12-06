import { Module } from '@nestjs/common';
import { KonstructorInvoiceModule } from '@app/konstructor/modules/konstructor-invoice';
import { AdminInvoicesController } from './controllers/admin-invoices.controller';

/**
 * Просмотр журнала выданных счетов в админке. Контроллер живёт только здесь,
 * чтобы не торчать в Swagger konstructor (ai/rules/app-api-surface.md).
 */
@Module({
    imports: [KonstructorInvoiceModule],
    controllers: [AdminInvoicesController],
})
export class AdminInvoicesModule {}
