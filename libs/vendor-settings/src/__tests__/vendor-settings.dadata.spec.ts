import {
    DADATA_API_KEY_KEY,
    DADATA_SECRET_KEY_KEY,
    DADATA_SETTING_KEYS,
} from '../vendor-settings.dadata';
import {
    VENDOR_SECRET_KEYS,
    VENDOR_SETTING_GROUP_INFO,
    vendorSettingOf,
} from '../vendor-settings.registry';

describe('реестр: DaData', () => {
    it('оба ключа в группе «dadata», с описанием группы', () => {
        for (const key of DADATA_SETTING_KEYS) {
            expect(vendorSettingOf(key).group).toBe('dadata');
        }
        expect(VENDOR_SETTING_GROUP_INFO.dadata.title).toContain('DaData');
    });

    it('кортеж ключей собран из именованных констант', () => {
        expect([...DADATA_SETTING_KEYS]).toEqual([
            DADATA_API_KEY_KEY,
            DADATA_SECRET_KEY_KEY,
        ]);
    });

    it('ключи хранятся зашифрованными', () => {
        for (const key of DADATA_SETTING_KEYS) {
            expect(VENDOR_SECRET_KEYS).toContain(key);
        }
    });
});
