import { Injectable, Logger } from '@nestjs/common';
import type { PaySiteKey } from '@lib/april-connect';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { parseSiteKeyOverrides } from '../lib/pay-site-keys';

/** Настройки портала для ссылок на оплату. */
export interface InvoicePayLinkSettings {
    /** `invoice_pay_link_enabled`. */
    readonly enabled: boolean;
    /** `invoice_pay_link_site_keys`: ИНН поставщика → организация сервера оплат. */
    readonly siteKeyOverrides: Readonly<Record<string, PaySiteKey>>;
}

const OFF: InvoicePayLinkSettings = { enabled: false, siteKeyOverrides: {} };

/**
 * Читает настройки конструктора портала. Настройка не прочиталась: ссылка
 * считается выключенной, вкладка «Счета» от этого не ломается.
 */
@Injectable()
export class InvoicePayLinkSettingsService {
    private readonly logger = new Logger(InvoicePayLinkSettingsService.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async read(domain: string): Promise<InvoicePayLinkSettings> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.konstructor,
            );
            return {
                enabled: Boolean(settings.invoicePayLinkEnabled),
                siteKeyOverrides: parseSiteKeyOverrides(
                    settings.invoicePaySiteKeys,
                ),
            };
        } catch (error) {
            this.logger.warn(
                `${domain}: настройки ссылки на оплату не прочитаны, считается выключенной: ${error instanceof Error ? error.message : String(error)}`,
            );
            return OFF;
        }
    }
}
