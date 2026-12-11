import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { DADATA_ENDPOINTS } from '../dadata.constants';
import {
    DadataAuthError,
    DadataKeyNotConfiguredError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
} from '../dadata.errors';
import { DadataHttpTransport } from '../dadata-http.transport';
import { DadataSettingsService } from '../dadata-settings.service';

describe('DadataHttpTransport', () => {
    let post: jest.Mock;
    let getCredentials: jest.Mock;
    let transport: DadataHttpTransport;

    beforeEach(() => {
        post = jest.fn();
        getCredentials = jest
            .fn()
            .mockResolvedValue({ apiKey: 'KEY', secretKey: null });
        transport = new DadataHttpTransport(
            { post } as unknown as HttpService,
            { getCredentials } as unknown as DadataSettingsService,
        );
    });

    const reply = (status: number, data: unknown = {}) =>
        post.mockReturnValue(of({ status, data }));

    it('шлёт POST с заголовком Token и возвращает suggestions', async () => {
        reply(200, { suggestions: [{ data: { inn: '1' } }] });
        const result = await transport.post(DADATA_ENDPOINTS.findParty, {
            query: '1',
        });
        expect(result).toHaveLength(1);
        const [url, body, config] = post.mock.calls[0] as [
            string,
            object,
            { headers: Record<string, string>; timeout: number },
        ];
        expect(url).toBe(
            'https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party',
        );
        expect(body).toEqual({ query: '1' });
        expect(config.headers.Authorization).toBe('Token KEY');
        expect(config.timeout).toBeGreaterThan(0);
    });

    it('пустой ответ — пустой массив', async () => {
        reply(200, {});
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, { query: '1' }),
        ).resolves.toEqual([]);
    });

    it.each([401, 403])('HTTP %i — DadataAuthError', async status => {
        reply(status);
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toBeInstanceOf(DadataAuthError);
    });

    it('429 — DadataRateLimitError', async () => {
        reply(429);
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toBeInstanceOf(DadataRateLimitError);
    });

    it.each([400, 413, 500])('HTTP %i — DadataRequestError', async status => {
        reply(status);
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toMatchObject({
            httpStatus: status,
            constructor: DadataRequestError,
        });
    });

    it('таймаут — DadataNetworkError с timeout=true', async () => {
        post.mockReturnValue(
            throwError(() => new AxiosError('timeout', 'ECONNABORTED')),
        );
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toMatchObject({ timeout: true });
    });

    it('сеть — DadataNetworkError с timeout=false', async () => {
        post.mockReturnValue(
            throwError(() => new AxiosError('down', 'ECONNREFUSED')),
        );
        const error: unknown = await transport
            .post(DADATA_ENDPOINTS.findBank, {})
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DadataNetworkError);
        expect((error as DadataNetworkError).timeout).toBe(false);
    });

    it('нет ключа — запрос не отправляется', async () => {
        getCredentials.mockRejectedValue(new DadataKeyNotConfiguredError());
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toBeInstanceOf(DadataKeyNotConfiguredError);
        expect(post).not.toHaveBeenCalled();
    });
});
