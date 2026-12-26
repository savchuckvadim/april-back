import { ConfigService } from '@nestjs/config';
import { memoryVendorSettings } from '@lib/portal-lib/store/vendor-settings/__tests__/memory-vendor-settings.fixture';
import { isMailReady, MailSettingsService } from '../mail-settings.service';

const ENV: Record<string, string> = {
    MAIL_HOST: 'smtp.env.ru',
    MAIL_PORT: '465',
    MAIL_LOGIN: 'env@example.ru',
    MAIL_PASSWORD: 'env-password',
};

const configOf = (env: Record<string, string>) =>
    ({ get: (key: string) => env[key] }) as unknown as ConfigService;

describe('MailSettingsService', () => {
    it('значение из админки важнее окружения', async () => {
        const { service: vendor } = memoryVendorSettings(ENV);
        await vendor.saveMany(
            [
                { key: 'MAIL_HOST', value: 'smtp.admin.ru' },
                { key: 'MAIL_PORT', value: '587' },
                { key: 'MAIL_PASSWORD', value: 'admin-password' },
            ],
            'vadim',
        );
        const service = new MailSettingsService(configOf(ENV), vendor);

        await expect(service.current()).resolves.toEqual({
            host: 'smtp.admin.ru',
            port: 587,
            secure: false,
            login: 'env@example.ru',
            password: 'admin-password',
            from: 'env@example.ru',
        });
    });

    it('без читателя настроек — окружение; отправитель по умолчанию — ящик', async () => {
        const settings = await new MailSettingsService(configOf(ENV)).current();
        expect(settings.from).toBe('env@example.ru');
        expect(settings.secure).toBe(true);
        expect(isMailReady(settings)).toBe(true);
    });

    it.each(['MAIL_HOST', 'MAIL_PORT', 'MAIL_LOGIN', 'MAIL_PASSWORD'])(
        'без %s почта не настроена',
        async key => {
            const service = new MailSettingsService(
                configOf({ ...ENV, [key]: '' }),
            );
            expect(isMailReady(await service.current())).toBe(false);
        },
    );

    it('мусор вместо порта — порт не задан', async () => {
        const service = new MailSettingsService(
            configOf({ ...ENV, MAIL_PORT: '465a' }),
        );
        expect((await service.current()).port).toBeNull();
    });
});
