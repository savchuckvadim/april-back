import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { DADATA_ENDPOINTS } from '../dadata.constants';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataKeyNotConfiguredError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
} from '../dadata.errors';
import { LEGAL_PARTY } from './dadata.fixtures';
import { DadataHttpTransport } from '../dadata-http.transport';
import { DadataSettingsService } from '../dadata-settings.service';
import { fakeRuntime } from './retry.fakes';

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
            fakeRuntime().runtime,
        );
    });

    const reply = (status: number, data: unknown = {}) =>
        post.mockReturnValue(of({ status, data }));

    it('шлёт POST с заголовком Token и возвращает suggestions', async () => {
        reply(200, { suggestions: [{ data: LEGAL_PARTY }] });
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

    it('пустой список suggestions — пустой массив', async () => {
        reply(200, { suggestions: [] });
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, { query: '1' }),
        ).resolves.toEqual([]);
    });

    it.each([
        ['пустой объект', {}],
        ['null', null],
        ['строка', 'oops'],
        ['suggestions не массив', { suggestions: 'x' }],
        ['suggestions объект', { suggestions: { 0: {} } }],
    ])(
        'сломанный ответ 2xx (%s) — DadataBadResponseError',
        async (_n, data) => {
            reply(200, data);
            await expect(
                transport.post(DADATA_ENDPOINTS.findBank, { query: '1' }),
            ).rejects.toBeInstanceOf(DadataBadResponseError);
        },
    );

    it('элементы не объекты или без data отбрасываются', async () => {
        reply(200, {
            suggestions: [
                null,
                5,
                'x',
                {},
                { data: null },
                { data: LEGAL_PARTY },
            ],
        });
        await expect(
            transport.post(DADATA_ENDPOINTS.findParty, { query: '1' }),
        ).resolves.toEqual([{ data: LEGAL_PARTY }]);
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
        const original = new AxiosError('timeout', 'ECONNABORTED');
        post.mockReturnValue(throwError(() => original));
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toMatchObject({
            timeout: true,
            cause: { message: 'timeout', code: 'ECONNABORTED' },
        });
    });

    it('сеть — DadataNetworkError с timeout=false', async () => {
        const original = new AxiosError('down', 'ECONNREFUSED');
        post.mockReturnValue(throwError(() => original));
        const error: unknown = await transport
            .post(DADATA_ENDPOINTS.findBank, {})
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DadataNetworkError);
        expect((error as DadataNetworkError).timeout).toBe(false);
        const cause = (error as DadataNetworkError).cause as Error & {
            code?: string;
        };
        expect(cause).toBeInstanceOf(Error);
        expect(cause).not.toBe(original);
        expect(cause.message).toBe('down');
        expect(cause.code).toBe('ECONNREFUSED');
    });

    it('конфиг запроса: заголовки, таймаут, без редиректов', async () => {
        reply(200, { suggestions: [] });
        await transport.post(DADATA_ENDPOINTS.findParty, { query: '1' });
        const config = (post.mock.calls[0] as unknown[])[2] as Record<
            string,
            unknown
        >;
        expect(config.maxRedirects).toBe(0);
        expect(config.timeout).toBe(4_000);
        expect(config.headers).toMatchObject({
            Authorization: 'Token KEY',
            'Content-Type': 'application/json',
        });
    });

    it.each([301, 302, 307, 308])(
        'редирект %i — DadataRequestError с понятным текстом, без ключа',
        async status => {
            reply(status);
            const error = await transport
                .post(DADATA_ENDPOINTS.findBank, {})
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(DadataRequestError);
            expect((error as Error).message).toContain('перенаправлением');
            expect((error as Error).message).not.toContain('KEY');
        },
    );

    it('нет ключа — запрос не отправляется', async () => {
        getCredentials.mockRejectedValue(new DadataKeyNotConfiguredError());
        await expect(
            transport.post(DADATA_ENDPOINTS.findBank, {}),
        ).rejects.toBeInstanceOf(DadataKeyNotConfiguredError);
        expect(post).not.toHaveBeenCalled();
    });
});
