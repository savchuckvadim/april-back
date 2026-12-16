import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { KonstructorInvoiceModule } from '../konstructor-invoice';
import { KonstructorInvoiceApiController } from './controllers/konstructor-invoice-api.controller';
import { KonstructorInvoiceApiUseCase } from './use-cases/invoice-api.use-case';

/**
 * Вкладка «Счета» конструктора: список счетов сделки и действия над ними
 * (`POST konstructor/invoices/...`).
 *
 * Отдельный модуль, подключённый только в `app.module.ts` конструктора:
 * админка импортирует `KonstructorInvoiceModule` ради сервиса, и контроллер
 * внутри него попал бы в её Swagger (ai/rules/app-api-surface.md).
 * PortalSessionModule даёт guard сессии портала.
 */
@Module({
    imports: [KonstructorInvoiceModule, PortalSessionModule],
    controllers: [KonstructorInvoiceApiController],
    providers: [KonstructorInvoiceApiUseCase],
})
export class KonstructorInvoiceApiModule {}
