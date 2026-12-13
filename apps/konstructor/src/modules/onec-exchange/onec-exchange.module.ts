import { Module } from '@nestjs/common';
import { PortalKeyCryptoService } from '@lib/portal-lib/store/keys/portal-key-crypto.service';
import { OnecCatalogModule } from '../onec-catalog';
import { OnecInvoicesController } from './controllers/onec-invoices.controller';
import { OnecPaymentsController } from './controllers/onec-payments.controller';
import { OnecKeyGuard } from './guards/onec-key.guard';
import { OnecTraceInterceptor } from './interceptors/onec-trace.interceptor';
import { OnecPaymentProcessor } from './processor/onec-payment.processor';
import { OnecPortalResolverService } from './services/onec-portal-resolver.service';
import { OnecPaymentModule } from './onec-payment.module';

/**
 * Обмен с 1С бухгалтера: ручки `onec/*` (ключ обмена портала), воркер
 * очереди `onec-payments`, журнал обмена в Telegram. Ядро оплат —
 * `OnecPaymentModule`, справочники и GUID для детализации —
 * `OnecCatalogModule`. Подключается только в приложении konstructor.
 */
@Module({
    imports: [OnecPaymentModule, OnecCatalogModule],
    controllers: [OnecPaymentsController, OnecInvoicesController],
    providers: [
        OnecPortalResolverService,
        OnecKeyGuard,
        OnecTraceInterceptor,
        OnecPaymentProcessor,
        // расшифровка ключа обмена: то же шифрование, что у остальных ключей портала
        PortalKeyCryptoService,
    ],
})
export class OnecExchangeModule {}
