import 'reflect-metadata';
import { INVOICE_STATUS } from '@app/konstructor/modules/konstructor-invoice';
import { InvoicePayLinkRepository } from '../repositories/invoice-pay-link.repository';
import { InvoicePayLinkSettingsService } from '../services/invoice-pay-link-settings.service';
import { InvoicePayLinkViewService } from '../services/invoice-pay-link-view.service';
import type { InvoicePayLink } from '../type/invoice-pay-link.type';
import { DOMAIN, payInvoice } from './pay-invoice.fixture';

const link = (invoiceId: string): InvoicePayLink => ({
    id: 'l1',
    portalId: 1,
    invoiceId,
    provider: 'april_connect',
    siteKey: 'april',
    externalId: invoiceId,
    payUrl: 'https://pay/x',
    qrUrl: null,
    status: 'pending',
    customerEmail: 'a@b.ru',
    amount: 45000,
    createdByUserId: 447,
    createdAt: new Date('2026-12-21T09:00:00Z'),
    updatedAt: new Date('2026-12-21T09:00:00Z'),
});

describe('InvoicePayLinkViewService', () => {
    const settings = { read: jest.fn() };
    const links = { findByInvoices: jest.fn() };
    let service: InvoicePayLinkViewService;

    beforeEach(() => {
        settings.read.mockReset().mockResolvedValue({
            enabled: true,
            siteKeyOverrides: {},
        });
        links.findByInvoices.mockReset().mockResolvedValue(new Map());
        service = new InvoicePayLinkViewService(
            settings as unknown as InvoicePayLinkSettingsService,
            links as unknown as InvoicePayLinkRepository,
        );
    });

    it('настройка выключена: кнопки нет, а выданная ссылка видна (она ещё принимает оплату)', async () => {
        settings.read.mockResolvedValue({
            enabled: false,
            siteKeyOverrides: {},
        });
        const linked = payInvoice({ id: 'linked-1' });
        links.findByInvoices.mockResolvedValue(
            new Map([[linked.id, link(linked.id)]]),
        );
        const result = await service.describe(DOMAIN, [payInvoice(), linked]);
        expect(result.get(payInvoice().id)).toEqual({
            payLink: null,
            payLinkAvailable: false,
        });
        expect(result.get(linked.id)?.payLink?.payUrl).toBe('https://pay/x');
        expect(result.get(linked.id)?.payLinkAvailable).toBe(false);
    });

    it('ссылки всех счетов одним запросом, кнопка по правилам каждого счёта', async () => {
        const ok = payInvoice();
        const org = payInvoice({ id: 'org-1', clientType: 'org' });
        const paid = payInvoice({ id: 'paid-1', status: INVOICE_STATUS.paid });
        links.findByInvoices.mockResolvedValue(
            new Map([[paid.id, link(paid.id)]]),
        );

        const result = await service.describe(DOMAIN, [ok, org, paid]);

        expect(links.findByInvoices).toHaveBeenCalledTimes(1);
        expect(links.findByInvoices).toHaveBeenCalledWith([
            ok.id,
            'org-1',
            'paid-1',
        ]);
        expect(result.get(ok.id)).toEqual({
            payLink: null,
            payLinkAvailable: true,
        });
        expect(result.get('org-1')).toEqual({
            payLink: null,
            payLinkAvailable: false,
        });
        expect(result.get('paid-1')).toEqual({
            payLink: {
                payUrl: 'https://pay/x',
                qrUrl: null,
                status: 'pending',
                email: 'a@b.ru',
                amount: 45000,
                createdAt: '2026-12-21T09:00:00.000Z',
                stale: false,
            },
            payLinkAvailable: false,
        });
    });

    it('у заменённого и аннулированного счёта ссылка помечена устаревшей, у действующего нет', async () => {
        const old = payInvoice({
            id: 'old-1',
            supersededAt: new Date('2026-12-17T00:00:00Z'),
        });
        const cancelled = payInvoice({
            id: 'canc-1',
            status: INVOICE_STATUS.cancelled,
        });
        const live = payInvoice({ id: 'live-1' });
        links.findByInvoices.mockResolvedValue(
            new Map([old, cancelled, live].map(i => [i.id, link(i.id)])),
        );
        const result = await service.describe(DOMAIN, [old, cancelled, live]);
        expect(result.get('old-1')?.payLink?.stale).toBe(true);
        expect(result.get('canc-1')?.payLink?.stale).toBe(true);
        expect(result.get('live-1')?.payLink?.stale).toBe(false);
    });

    it('сбой чтения ссылок не ломает список', async () => {
        links.findByInvoices.mockRejectedValue(new Error('db down'));
        const result = await service.describe(DOMAIN, [payInvoice()]);
        expect(result.get(payInvoice().id)).toEqual({
            payLink: null,
            payLinkAvailable: true,
        });
    });

    it('пустой список: настройку не читаем', async () => {
        await expect(service.describe(DOMAIN, [])).resolves.toEqual(new Map());
        expect(settings.read).not.toHaveBeenCalled();
    });
});
