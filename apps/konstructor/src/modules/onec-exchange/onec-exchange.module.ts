import { Module } from '@nestjs/common';
import { QueueModule } from '@lib/queue/queue.module';
import { PortalKeyCryptoService } from '@lib/portal-lib/store/keys/portal-key-crypto.service';
import { KonstructorInvoiceModule } from '../konstructor-invoice';
import { OnecInvoicesController } from './controllers/onec-invoices.controller';
import { OnecPaymentsController } from './controllers/onec-payments.controller';
import { OnecKeyGuard } from './guards/onec-key.guard';
import { OnecInvoicePaymentPublisher } from './services/onec-invoice-payment-publisher.service';
import { OnecPaymentProcessor } from './processor/onec-payment.processor';
import { OnecPaymentPrismaRepository } from './repositories/onec-payment.prisma.repository';
import { OnecPaymentRepository } from './repositories/onec-payment.repository';
import { OnecPaymentMatchService } from './services/onec-payment-match.service';
import { OnecPaymentService } from './services/onec-payment.service';
import { OnecPortalResolverService } from './services/onec-portal-resolver.service';

/**
 * Обмен с 1С бухгалтера: ручки `onec/*` (ключ обмена портала), приём оплат и
 * воркер очереди `onec-payments`. Подключается только в приложении
 * konstructor: в админке воркер не нужен.
 */
@Module({
    imports: [KonstructorInvoiceModule, QueueModule],
    controllers: [OnecPaymentsController, OnecInvoicesController],
    providers: [
        OnecPaymentService,
        OnecPaymentMatchService,
        OnecInvoicePaymentPublisher,
        OnecPortalResolverService,
        OnecKeyGuard,
        OnecPaymentProcessor,
        // расшифровка ключа обмена: то же шифрование, что у остальных ключей портала
        PortalKeyCryptoService,
        {
            provide: OnecPaymentRepository,
            useClass: OnecPaymentPrismaRepository,
        },
    ],
})
export class OnecExchangeModule {}
