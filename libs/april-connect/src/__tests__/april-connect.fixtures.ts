import type { PayLink, PayLinkRequestItem } from '../pay.types';

export function payItem(externalId: string): PayLinkRequestItem {
    return {
        external_id: externalId,
        site_key: 'april',
        invoice_number: `АПР-${externalId}`,
        amount: 15400,
        customer_email: 'buh@client-company.ru',
        description:
            'Информационно-правовое обслуживание ГАРАНТ за декабрь 2026',
        deal_id: '48219',
    };
}

export function payLink(externalId: string): PayLink {
    return {
        external_id: externalId,
        token: `tok-${externalId}`,
        pay_url: `https://april-garant.ru/pay/tok-${externalId}`,
        qr_url: null,
        status: 'pending',
    };
}
