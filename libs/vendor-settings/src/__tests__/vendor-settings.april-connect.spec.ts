import {
    APRIL_CONNECT_PAY_API_KEY_KEY,
    APRIL_CONNECT_PAY_BASE_URL_KEY,
    APRIL_CONNECT_SETTING_KEYS,
} from '../vendor-settings.april-connect';
import { validateHttpsUrl, validateUrl } from '../vendor-settings.validators';
import {
    VENDOR_SECRET_KEYS,
    VENDOR_SETTING_GROUP_INFO,
    vendorSettingOf,
} from '../vendor-settings.registry';

describe('реестр: сервер оплат СБП (april-connect)', () => {
    it('оба поля в группе «april-connect», у группы есть описание', () => {
        for (const key of APRIL_CONNECT_SETTING_KEYS) {
            expect(vendorSettingOf(key).group).toBe('april-connect');
        }
        expect(VENDOR_SETTING_GROUP_INFO['april-connect'].title).toContain(
            'Сервер оплат',
        );
    });

    it('ключ API — секрет, адрес — открытый, с умолчанием april-garant.ru', () => {
        expect(VENDOR_SECRET_KEYS).toContain(APRIL_CONNECT_PAY_API_KEY_KEY);
        expect(VENDOR_SECRET_KEYS).not.toContain(
            APRIL_CONNECT_PAY_BASE_URL_KEY,
        );
        expect(
            vendorSettingOf(APRIL_CONNECT_PAY_BASE_URL_KEY).defaultValue,
        ).toBe('https://april-garant.ru');
    });

    it('адрес проверяется перед сохранением', () => {
        const validate = vendorSettingOf(
            APRIL_CONNECT_PAY_BASE_URL_KEY,
        ).validate!;
        expect(validate('https://april-garant.ru')).toBeNull();
        expect(validate('не адрес')).not.toBeNull();
    });

    it('адрес сервера оплат: http запрещён, кроме localhost и 127.0.0.1', () => {
        const validate = vendorSettingOf(
            APRIL_CONNECT_PAY_BASE_URL_KEY,
        ).validate!;
        expect(validate('http://april-garant.ru')).not.toBeNull();
        expect(validate('http://localhost.evil.ru')).not.toBeNull();
        expect(validate('ftp://april-garant.ru')).not.toBeNull();
        expect(validate('http://localhost:8000')).toBeNull();
        expect(validate('http://127.0.0.1:8000')).toBeNull();
        expect(validate('http://[::1]:8000')).toBeNull();
        expect(validate('HTTPS://April-Garant.ru')).toBeNull();
        expect(validate('HTTP://LOCALHOST:8000')).toBeNull();
        expect(validate('HTTP://April-Garant.ru')).not.toBeNull();
    });

    it('validateHttpsUrl не меняет validateUrl других ключей', () => {
        expect(validateUrl('http://eu-proxy.example.ru/p')).toBeNull();
        expect(validateHttpsUrl('http://eu-proxy.example.ru/p')).not.toBeNull();
    });
});
