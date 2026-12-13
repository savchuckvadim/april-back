import { Module } from '@nestjs/common';
import { PBXModule } from '@lib/pbx';
import { DocumentCounterServiceModule } from '@lib/portal-lib/konstructor/document-counter';
import { KonstructorInvoiceModule } from '@app/konstructor/modules/konstructor-invoice';
import { InvoiceNumberGuardService } from './services/invoice-number-guard.service';

/**
 * Сторож номера счёта для генерации КП (Word и PDF): номер, занятый счётом с
 * другим составом, меняется на следующий из нумератора. Без ручек: счётчик
 * берётся сервисным модулем.
 */
@Module({
    imports: [
        KonstructorInvoiceModule,
        DocumentCounterServiceModule,
        PBXModule,
    ],
    providers: [InvoiceNumberGuardService],
    exports: [InvoiceNumberGuardService],
})
export class InvoiceNumberGuardModule {}
