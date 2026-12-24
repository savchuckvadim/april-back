import type { VendorSettingsReader } from '@lib/vendor-settings';
import { AprilConnectSettingsService } from '../april-connect-settings.service';
import {
    AprilConnectInsecureBaseUrlError,
    AprilConnectKeyNotConfiguredError,
} from '../april-connect.errors';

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

    it.each([
        'http://pay.example.ru',
        'ftp://pay.example.ru',
        'pay.example.ru',
        'http://localhost.evil.ru',
    ])('небезопасный адрес «%s» из админки отклоняется', async baseUrl => {
        const service = new AprilConnectSettingsService(
            config,
            reader({
                APRIL_CONNECT_PAY_API_KEY: 'secret',
                APRIL_CONNECT_PAY_BASE_URL: baseUrl,
            }),
        );
        await expect(service.getCredentials()).rejects.toBeInstanceOf(
            AprilConnectInsecureBaseUrlError,
        );
    });

    it('http допустим для localhost и 127.0.0.1', async () => {
        for (const baseUrl of [
            'http://localhost:8000',
            'http://127.0.0.1:8000/',
        ]) {
            const service = new AprilConnectSettingsService(
                config,
                reader({
                    APRIL_CONNECT_PAY_API_KEY: 'secret',
                    APRIL_CONNECT_PAY_BASE_URL: baseUrl,
                }),
            );
            await expect(service.getCredentials()).resolves.toMatchObject({
                baseUrl: baseUrl.replace(/\/+$/, ''),
            });
        }
    });

    it('адрес из env с пробелами вокруг обрезается и проверяется', async () => {
        const env: Record<string, string> = {
            APRIL_CONNECT_PAY_API_KEY: 'from-env',
            APRIL_CONNECT_PAY_BASE_URL: '  https://pay.example.ru/ ',
        };
        const service = new AprilConnectSettingsService({
            get: (key: string) => env[key],
        } as never);
        await expect(service.getCredentials()).resolves.toMatchObject({
            baseUrl: 'https://pay.example.ru',
        });
    });

    it('адрес из env проверяется так же, ключ по http не уходит', async () => {
        const env: Record<string, string> = {
            APRIL_CONNECT_PAY_API_KEY: 'from-env',
            APRIL_CONNECT_PAY_BASE_URL: 'http://pay.example.ru',
        };
        const service = new AprilConnectSettingsService({
            get: (key: string) => env[key],
        } as never);
        await expect(service.getCredentials()).rejects.toBeInstanceOf(
            AprilConnectInsecureBaseUrlError,
        );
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
