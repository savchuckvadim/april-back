import { ConfigService } from '@nestjs/config';
import type { VendorSettingsReader } from '@lib/vendor-settings';
import { DadataKeyNotConfiguredError } from '../dadata.errors';
import { DadataSettingsService } from '../dadata-settings.service';

const readerOf = (
    values: Record<string, string | null>,
): VendorSettingsReader => ({
    get: key => Promise.resolve(values[key] ?? null),
    getMany: keys =>
        Promise.resolve(
            Object.fromEntries(keys.map(k => [k, values[k] ?? null])),
        ),
});

describe('DadataSettingsService', () => {
    const config = { get: jest.fn() } as unknown as ConfigService;

    it('берёт ключи из настроек вендора', async () => {
        const service = new DadataSettingsService(
            config,
            readerOf({ DADATA_API_KEY: ' k ', DADATA_SECRET_KEY: 's' }),
        );
        await expect(service.getCredentials()).resolves.toEqual({
            apiKey: 'k',
            secretKey: 's',
        });
    });

    it('секрет необязателен', async () => {
        const service = new DadataSettingsService(
            config,
            readerOf({ DADATA_API_KEY: 'k' }),
        );
        await expect(service.getCredentials()).resolves.toEqual({
            apiKey: 'k',
            secretKey: null,
        });
    });

    it('нет ключа — понятная ошибка', async () => {
        const service = new DadataSettingsService(config, readerOf({}));
        await expect(service.getCredentials()).rejects.toThrow(
            DadataKeyNotConfiguredError,
        );
        await expect(service.getCredentials()).rejects.toThrow(
            'Ключ DaData не настроен',
        );
    });

    it('без читателя настроек — запасной путь через env', async () => {
        const envConfig = {
            get: (key: string) =>
                key === 'DADATA_API_KEY' ? 'env-key' : undefined,
        } as unknown as ConfigService;
        const service = new DadataSettingsService(envConfig);
        await expect(service.getCredentials()).resolves.toMatchObject({
            apiKey: 'env-key',
        });
    });
});
