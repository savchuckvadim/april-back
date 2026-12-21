import 'reflect-metadata';
import {
    AprilConnectBadResponseError,
    AprilConnectInsecureBaseUrlError,
    AprilConnectInvalidItemError,
    AprilConnectKeyNotConfiguredError,
    AprilConnectAuthError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    AprilConnectValidationError,
    PayLinksClient,
} from '@lib/april-connect';
import { AprilConnectPayLinkProvider } from '../providers/april-connect-pay-link.provider';
import { PayLinkProviderError } from '../providers/invoice-pay-link.provider';

const INPUT = {
    externalId: 'inv-1',
    siteKey: 'april',
    invoiceNumber: '112-551',
    amount: 45000,
    customerEmail: 'a@b.ru',
    description: 'Оплата по счёту № 112-551 от 16.12.2026',
    dealId: 105819,
};

describe('AprilConnectPayLinkProvider', () => {
    const client = { createPayLink: jest.fn() };
    let provider: AprilConnectPayLinkProvider;

    beforeEach(() => {
        client.createPayLink.mockReset();
        provider = new AprilConnectPayLinkProvider(
            client as unknown as PayLinksClient,
        );
    });

    it('код сервиса april_connect', () => {
        expect(provider.code).toBe('april_connect');
    });

    it('запрос в формате сервера оплат, ответ в нейтральном виде', async () => {
        client.createPayLink.mockResolvedValue({
            external_id: 'inv-1',
            pay_url: 'https://pay/x',
            qr_url: 'https://pay/x.png',
            token: null,
            status: 'pending',
        });
        await expect(provider.create(INPUT)).resolves.toEqual({
            payUrl: 'https://pay/x',
            qrUrl: 'https://pay/x.png',
            status: 'pending',
            externalId: 'inv-1',
        });
        expect(client.createPayLink).toHaveBeenCalledWith({
            external_id: 'inv-1',
            site_key: 'april',
            invoice_number: '112-551',
            amount: 45000,
            customer_email: 'a@b.ru',
            description: 'Оплата по счёту № 112-551 от 16.12.2026',
            deal_id: '105819',
        });
    });

    it('неизвестный статус сервиса — unknown', async () => {
        client.createPayLink.mockResolvedValue({
            external_id: 'inv-1',
            pay_url: 'https://pay/x',
            qr_url: null,
            token: null,
            status: 'unknown',
        });
        await expect(provider.create(INPUT)).resolves.toMatchObject({
            status: 'unknown',
            qrUrl: null,
        });
    });

    it('неизвестная организация не уходит в сеть', async () => {
        await expect(
            provider.create({ ...INPUT, siteKey: 'moscow' }),
        ).rejects.toMatchObject({ kind: 'rejected' });
        expect(client.createPayLink).not.toHaveBeenCalled();
    });

    it.each([
        [
            'ключ не задан',
            new AprilConnectKeyNotConfiguredError(),
            'not_configured',
        ],
        [
            'адрес небезопасный',
            new AprilConnectInsecureBaseUrlError('http'),
            'not_configured',
        ],
        ['422', new AprilConnectValidationError([]), 'rejected'],
        [
            'счёт не прошёл проверку',
            new AprilConnectInvalidItemError(0, 'amount', 'мало'),
            'rejected',
        ],
        ['ключ отклонён', new AprilConnectAuthError(403), 'not_configured'],
        ['5xx', new AprilConnectRequestError(503), 'unavailable'],
        ['4xx', new AprilConnectRequestError(400, 'bad'), 'unavailable'],
        ['сеть', new AprilConnectNetworkError(false), 'unavailable'],
        ['таймаут', new AprilConnectNetworkError(true), 'unavailable'],
        [
            'ответ не по контракту',
            new AprilConnectBadResponseError('нет items'),
            'unavailable',
        ],
    ])('%s: вид сбоя %s', async (_name, error, kind) => {
        client.createPayLink.mockRejectedValue(error);
        const caught: unknown = await provider
            .create(INPUT)
            .catch((e: unknown) => e);
        expect(caught).toBeInstanceOf(PayLinkProviderError);
        expect(caught).toMatchObject({ kind, origin: error.name });
    });

    it('ошибка HTTP: в тексте только код, без detail сервера (там может быть почта)', async () => {
        client.createPayLink.mockRejectedValue(
            new AprilConnectRequestError(400, 'bad email client@example.ru'),
        );
        const caught: unknown = await provider
            .create(INPUT)
            .catch((e: unknown) => e);
        expect((caught as Error).message).toBe('HTTP 400');
    });

    it('чужая ошибка (баг кода) уходит как есть', async () => {
        const bug = new TypeError('x');
        client.createPayLink.mockRejectedValue(bug);
        await expect(provider.create(INPUT)).rejects.toBe(bug);
    });
});
