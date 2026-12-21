import { Module } from '@nestjs/common';
import { SalesDocumentFlowModule } from '../sales-document-flow/sales-document-flow.module';
import { InvoiceIssuedPublisherService } from './services/invoice-issued-publisher.service';

/**
 * Общее для потоков, которые выдают счета (КП в Word и в PDF, ручка «только
 * счёт»): событие журнала «счета выданы» и постановка в поток продаж.
 * Без ручек. `EventEmitter2` приходит из корня приложения (необязательно).
 */
@Module({
    imports: [SalesDocumentFlowModule],
    providers: [InvoiceIssuedPublisherService],
    exports: [InvoiceIssuedPublisherService],
})
export class InvoiceIssueModule {}
