import { Module } from '@nestjs/common';
import { AprilConnectModule } from '@lib/april-connect';
import { PBXModule } from '@lib/pbx';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { AprilConnectPayLinkProvider } from './providers/april-connect-pay-link.provider';
import { InvoicePayLinkProviders } from './providers/invoice-pay-link-providers';
import { InvoicePayLinkPrismaRepository } from './repositories/invoice-pay-link.prisma.repository';
import { InvoicePayLinkRepository } from './repositories/invoice-pay-link.repository';
import { InvoicePayLinkSettingsService } from './services/invoice-pay-link-settings.service';
import { InvoicePayLinkTimelineService } from './services/invoice-pay-link-timeline.service';
import { InvoicePayLinkViewService } from './services/invoice-pay-link-view.service';

/**
 * Ссылки на оплату счетов физлиц: настройки портала, выбор сервиса ссылок,
 * хранение и комментарий в сделку. Контроллеров нет: ручка
 * `POST konstructor/invoices/:id/pay-link` живёт в KonstructorInvoiceApiModule,
 * который подключён только в `app.module.ts` конструктора.
 * AprilConnectModule даёт клиента сервера оплат (адрес и ключ — настройки
 * вендора), PBXModule комментарий в таймлайн.
 */
@Module({
    imports: [AprilConnectModule, PBXModule, PortalAppSettingsModule],
    providers: [
        AprilConnectPayLinkProvider,
        InvoicePayLinkProviders,
        InvoicePayLinkSettingsService,
        InvoicePayLinkTimelineService,
        InvoicePayLinkViewService,
        {
            provide: InvoicePayLinkRepository,
            useClass: InvoicePayLinkPrismaRepository,
        },
    ],
    exports: [
        InvoicePayLinkProviders,
        InvoicePayLinkSettingsService,
        InvoicePayLinkTimelineService,
        InvoicePayLinkViewService,
        InvoicePayLinkRepository,
    ],
})
export class InvoicePayLinkModule {}
