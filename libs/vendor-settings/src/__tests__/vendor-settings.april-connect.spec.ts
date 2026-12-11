import {
    APRIL_CONNECT_PAY_API_KEY_KEY,
    APRIL_CONNECT_PAY_BASE_URL_KEY,
    APRIL_CONNECT_SETTING_KEYS,
} from '../vendor-settings.april-connect';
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
});
