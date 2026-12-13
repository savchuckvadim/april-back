import { Module } from '@nestjs/common';
import { QueueModule } from '@lib/queue/queue.module';
import { KonstructorInvoiceModule } from '../konstructor-invoice';
import { OnecInvoicePaymentPublisher } from './services/onec-invoice-payment-publisher.service';
import { OnecPaymentPrismaRepository } from './repositories/onec-payment.prisma.repository';
import { OnecPaymentRepository } from './repositories/onec-payment.repository';
import { OnecPaymentMatchService } from './services/onec-payment-match.service';
import { OnecPaymentService } from './services/onec-payment.service';

/**
 * Ядро оплат из 1С: приём, раскладка по счетам, события в поток продаж,
 * ручная привязка. Без ручек и воркера (ai/rules/app-api-surface.md):
 * админка берёт его ради привязки, ручки 1С и воркер очереди — в
 * `OnecExchangeModule` приложения konstructor.
 */
@Module({
    imports: [KonstructorInvoiceModule, QueueModule],
    providers: [
        OnecPaymentService,
        OnecPaymentMatchService,
        OnecInvoicePaymentPublisher,
        {
            provide: OnecPaymentRepository,
            useClass: OnecPaymentPrismaRepository,
        },
    ],
    exports: [
        OnecPaymentService,
        OnecPaymentMatchService,
        KonstructorInvoiceModule,
    ],
})
export class OnecPaymentModule {}
