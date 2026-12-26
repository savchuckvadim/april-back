import { ConfigService } from '@nestjs/config';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { MailSettingsService } from '@lib/mail';
import { memoryVendorSettings } from '@lib/portal-lib/store/vendor-settings/__tests__/memory-vendor-settings.fixture';
import { MailSettingsSaveService } from '../services/mail-settings-save.service';
import { MailSettingsStatusService } from '../services/mail-settings-status.service';

const UPDATE = {
    host: 'smtp.example.ru',
    port: 465,
    login: 'box@example.ru',
    password: 'app-password',
};

function setup(env: Record<string, string> = {}) {
    const { service: vendor, repository } = memoryVendorSettings(env);
    const config = { get: (key: string) => env[key] };
    const mail = new MailSettingsService(
        config as unknown as ConfigService,
        vendor,
    );
    const statuses = new MailSettingsStatusService(vendor, mail);
    const saving = new MailSettingsSaveService(vendor, statuses);
    return { saving, repository };
}

describe('MailSettingsSaveService', () => {
    it('пишет набор разом; пустой отправитель — ящик, а не значение окружения', async () => {
        const { saving } = setup({ SMTP_FROM: 'old@example.ru' });
        const status = await saving.save(UPDATE, 'vadim');

        expect(status).toMatchObject({
            configured: true,
            source: 'admin',
            host: 'smtp.example.ru',
            port: 465,
            secure: true,
            from: 'box@example.ru',
            passwordSet: true,
            warnings: [],
            updatedBy: 'vadim',
        });
        expect(JSON.stringify(status)).not.toContain('app-password');
    });

    it.each([
        { host: 'https://smtp.example.ru' },
        { host: 'smtp.example.ru:465' },
        { port: 70000 },
        { login: 'box' },
    ])('плохое поле %o — 400, не пишется ничего', async patch => {
        const { saving, repository } = setup();
        await expect(
            saving.save({ ...UPDATE, ...patch }, null),
        ).rejects.toBeInstanceOf(UserInputException);
        expect(repository.rows.size).toBe(0);
    });

    it('пустой пароль оставляет сохранённый, пока сервер и ящик те же', async () => {
        const { saving, repository } = setup();
        await saving.save(UPDATE, null);

        await saving.save({ ...UPDATE, port: 587, password: '' }, null);
        expect(repository.rows.get('MAIL_PASSWORD')?.value).toBe(
            'enc(app-password)',
        );
        expect(repository.rows.get('MAIL_PORT')?.value).toBe('587');

        for (const patch of [
            { host: 'smtp.other.ru' },
            { login: 'other@example.ru' },
        ]) {
            await expect(
                saving.save({ ...UPDATE, ...patch, password: null }, null),
            ).rejects.toThrow('Введите пароль ящика');
        }
        expect(repository.rows.get('MAIL_HOST')?.value).toBe('smtp.example.ru');
    });

    it('пустой пароль без сохранённого в админке — 400', async () => {
        const { saving, repository } = setup({
            MAIL_HOST: UPDATE.host,
            MAIL_LOGIN: UPDATE.login,
            MAIL_PASSWORD: 'env-password',
        });
        await expect(
            saving.save({ ...UPDATE, password: '' }, null),
        ).rejects.toThrow('Введите пароль ящика');
        expect(repository.rows.size).toBe(0);
    });

    it('сброс убирает набор из админки — действует окружение', async () => {
        const { saving, repository } = setup({ MAIL_HOST: 'smtp.env.ru' });
        await saving.save(UPDATE, null);

        const status = await saving.reset(null);
        expect(repository.rows.size).toBe(0);
        expect(status).toMatchObject({
            source: 'env',
            host: 'smtp.env.ru',
            envAvailable: true,
            updatedAt: null,
        });
    });
});
