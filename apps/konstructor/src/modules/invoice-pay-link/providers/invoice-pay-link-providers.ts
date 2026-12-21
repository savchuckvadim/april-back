import { Injectable } from '@nestjs/common';
import { AprilConnectPayLinkProvider } from './april-connect-pay-link.provider';
import type { InvoicePayLinkProvider } from './invoice-pay-link.provider';

/**
 * Единственное место, где выбирается сервис ссылок для портала. Сейчас у
 * всех порталов это сервер оплат april-connect; когда у портала появится свой
 * сервис, выбор по домену добавляется здесь.
 */
@Injectable()
export class InvoicePayLinkProviders {
    constructor(private readonly aprilConnect: AprilConnectPayLinkProvider) {}

    /** Сервис ссылок портала. */
    forPortal(domain: string): InvoicePayLinkProvider {
        void domain;
        return this.aprilConnect;
    }
}
