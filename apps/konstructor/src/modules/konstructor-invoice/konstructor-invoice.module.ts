import { Module } from '@nestjs/common';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { KonstructorInvoiceService } from './services/konstructor-invoice.service';
import { KonstructorInvoicePrismaRepository } from './repositories/konstructor-invoice.prisma.repository';
import { KonstructorInvoiceRepository } from './repositories/konstructor-invoice.repository';
import { InvoicesIssuedListener } from './listeners/invoices-issued.listener';

/**
 * Журнал выданных счетов конструктора. Контроллеров нет: генерация КП бросает
 * событие «счета выданы» (`KONSTRUCTOR_INVOICES_ISSUED`), слушатель пишет
 * строки; читает их оплата из 1С (второй этап). Наружу уходит сервис.
 * Событиям нужен `EventEmitterModule.forRoot()` в корне приложения.
 */
@Module({
    // настройка портала «Счета и оплаты из 1С» (onec_invoices_enabled)
    // реквизиты поставщика по providerId запроса
    imports: [PortalAppSettingsModule, ProviderModule],
    providers: [
        KonstructorInvoiceService,
        InvoicesIssuedListener,
        {
            provide: KonstructorInvoiceRepository,
            useClass: KonstructorInvoicePrismaRepository,
        },
    ],
    exports: [KonstructorInvoiceService],
})
export class KonstructorInvoiceModule {}
