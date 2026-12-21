import { Module } from '@nestjs/common';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { PBXModule } from '@lib/pbx';
import { KonstructorInvoiceService } from './services/konstructor-invoice.service';
import { KonstructorInvoicePrismaRepository } from './repositories/konstructor-invoice.prisma.repository';
import { KonstructorInvoiceRepository } from './repositories/konstructor-invoice.repository';
import { InvoiceSideEffectsService } from './services/invoice-side-effects.service';
import { InvoicesIssuedListener } from './listeners/invoices-issued.listener';

/**
 * Журнал выданных счетов конструктора. Контроллеров нет: генерация КП бросает
 * событие «счета выданы» (`KONSTRUCTOR_INVOICES_ISSUED`), слушатель пишет
 * строки; читает их оплата из 1С (второй этап). Наружу уходит сервис.
 * Событиям нужен `EventEmitterModule.forRoot()` в корне приложения.
 */
@Module({
    // настройки портала «Счета в конструкторе» и «Счета и оплаты из 1С»
    // (konstructor_invoices_enabled, onec_invoices_enabled)
    // реквизиты поставщика по providerId запроса
    // PBXModule: комментарий в сделку и удаление файла на Диске
    imports: [PortalAppSettingsModule, ProviderModule, PBXModule],
    providers: [
        KonstructorInvoiceService,
        InvoiceSideEffectsService,
        InvoicesIssuedListener,
        {
            provide: KonstructorInvoiceRepository,
            useClass: KonstructorInvoicePrismaRepository,
        },
    ],
    exports: [KonstructorInvoiceService],
})
export class KonstructorInvoiceModule {}
