import {
    isBitrixWebhookKey,
    maskBitrixWebhook,
    parseBitrixWebhook,
} from '../portal-webhook-key.util';

describe('portal-webhook-key.util', () => {
    describe('isBitrixWebhookKey', () => {
        it.each(['rest/1/abc123', 'rest/15/AbC9/', ' rest/1/abc '])(
            'вебхук: %p',
            value => expect(isBitrixWebhookKey(value)).toBe(true),
        );

        it.each([null, undefined, '', 'sk_live_123', 'rest/abc', '1/abc'])(
            'не вебхук: %p',
            value => expect(isBitrixWebhookKey(value)).toBe(false),
        );
    });

    describe('parseBitrixWebhook', () => {
        it('полный адрес из Битрикс24 → путь без слеша на конце', () => {
            expect(
                parseBitrixWebhook(
                    'https://april-dev.bitrix24.ru/rest/1/abc123/',
                    'april-dev.bitrix24.ru',
                ),
            ).toEqual({ ok: true, key: 'rest/1/abc123' });
        });

        it('сам путь тоже принимается', () => {
            expect(parseBitrixWebhook('/rest/7/xyz/')).toEqual({
                ok: true,
                key: 'rest/7/xyz',
            });
        });

        it('домен сравнивается без учёта регистра', () => {
            expect(
                parseBitrixWebhook(
                    'https://April-Dev.bitrix24.ru/rest/1/abc',
                    'april-dev.bitrix24.ru',
                ).ok,
            ).toBe(true);
        });

        it('вебхук чужого портала отклоняется', () => {
            const result = parseBitrixWebhook(
                'https://other.bitrix24.ru/rest/1/abc/',
                'april-dev.bitrix24.ru',
            );
            expect(result.ok).toBe(false);
        });

        it.each(['', '   ', 'https://', 'abc', 'https://p.bitrix24.ru/crm/'])(
            'мусор отклоняется: %p',
            value => expect(parseBitrixWebhook(value).ok).toBe(false),
        );
    });

    describe('maskBitrixWebhook', () => {
        it.each([
            ['rest/1/abcdef123456', 'rest/1/…3456'],
            ['rest/15/abcdef123456/', 'rest/15/…3456'],
            ['sk_live_123', '…'],
            [null, null],
            ['', null],
        ])('%p → %p', (value, masked) =>
            expect(maskBitrixWebhook(value)).toBe(masked),
        );
    });
});
