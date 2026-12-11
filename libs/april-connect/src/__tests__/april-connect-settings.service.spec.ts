import type { VendorSettingsReader } from '@lib/vendor-settings';
import { AprilConnectSettingsService } from '../april-connect-settings.service';
import { AprilConnectKeyNotConfiguredError } from '../april-connect.errors';

function reader(values: Record<string, string | null>): VendorSettingsReader {
    return {
        get: key => Promise.resolve(values[key] ?? null),
        getMany: keys =>
            Promise.resolve(
                Object.fromEntries(keys.map(key => [key, values[key] ?? null])),
            ),
    };
}

const config = { get: () => undefined } as never;

describe('AprilConnectSettingsService', () => {
    it('ключа нет — понятная ошибка про настройку в админке', async () => {
        const service = new AprilConnectSettingsService(config, reader({}));
        await expect(service.getCredentials()).rejects.toBeInstanceOf(
            AprilConnectKeyNotConfiguredError,
        );
    });

    it('ключ из пробелов считается незаданным', async () => {
        const service = new AprilConnectSettingsService(
            config,
            reader({ APRIL_CONNECT_PAY_API_KEY: '   ' }),
        );
        await expect(service.getCredentials()).rejects.toBeInstanceOf(
            AprilConnectKeyNotConfiguredError,
        );
    });

    it('адрес не задан — действует april-garant.ru, ключ обрезан от пробелов', async () => {
        const service = new AprilConnectSettingsService(
            config,
            reader({ APRIL_CONNECT_PAY_API_KEY: ' secret ' }),
        );
        await expect(service.getCredentials()).resolves.toEqual({
            baseUrl: 'https://april-garant.ru',
            apiKey: 'secret',
        });
    });

    it('свой адрес из админки — без «/» в конце', async () => {
        const service = new AprilConnectSettingsService(
            config,
            reader({
                APRIL_CONNECT_PAY_API_KEY: 'secret',
                APRIL_CONNECT_PAY_BASE_URL: 'https://pay.example.ru//',
            }),
        );
        await expect(service.getCredentials()).resolves.toEqual({
            baseUrl: 'https://pay.example.ru',
            apiKey: 'secret',
        });
    });

    it('без VendorSettingsModule читает env', async () => {
        const env: Record<string, string> = {
            APRIL_CONNECT_PAY_API_KEY: 'from-env',
        };
        const service = new AprilConnectSettingsService({
            get: (key: string) => env[key],
        } as never);
        await expect(service.getCredentials()).resolves.toEqual({
            baseUrl: 'https://april-garant.ru',
            apiKey: 'from-env',
        });
    });
});
