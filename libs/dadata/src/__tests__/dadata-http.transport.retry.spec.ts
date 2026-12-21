import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { DADATA_ENDPOINTS } from '../dadata.constants';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
} from '../dadata.errors';
import { DadataSettingsService } from '../dadata-settings.service';
import { DadataHttpTransport } from '../dadata-http.transport';
import { LEGAL_PARTY } from './dadata.fixtures';
import { fakeRuntime } from './retry.fakes';

const OK = { status: 200, data: { suggestions: [{ data: LEGAL_PARTY }] } };
const netError = (code: string) =>
    throwError(() => new AxiosError('boom', code));

describe('DadataHttpTransport: повторы', () => {
    let post: jest.Mock;
    let warn: jest.SpyInstance;
    let clock: ReturnType<typeof fakeRuntime>;
    let transport: DadataHttpTransport;

    beforeEach(() => {
        post = jest.fn();
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        clock = fakeRuntime();
        transport = new DadataHttpTransport(
            { post } as unknown as HttpService,
            {
                getCredentials: jest
                    .fn()
                    .mockResolvedValue({ apiKey: 'SECRET-KEY' }),
            } as unknown as DadataSettingsService,
            clock.runtime,
        );
    });
    afterEach(() => warn.mockRestore());

    const call = () =>
        transport.post(DADATA_ENDPOINTS.findParty, { query: '7719402047' });

    it.each([500, 502, 503, 429])(
        'HTTP %i, затем успех — результат со 2-й попытки',
        async status => {
            post.mockReturnValueOnce(of({ status, data: {} }));
            post.mockReturnValueOnce(of(OK));
            await expect(call()).resolves.toHaveLength(1);
            expect(post).toHaveBeenCalledTimes(2);
            expect(warn).toHaveBeenCalledTimes(1);
        },
    );

    it('два сбоя подряд, успех на 3-й попытке; паузы около 300 и 900 мс', async () => {
        post.mockReturnValueOnce(netError('ECONNRESET'));
        post.mockReturnValueOnce(of({ status: 503, data: {} }));
        post.mockReturnValueOnce(of(OK));
        await expect(call()).resolves.toHaveLength(1);
        expect(post).toHaveBeenCalledTimes(3);
        expect(clock.sleeps).toEqual([300, 900]);
    });

    it.each([
        'ECONNRESET',
        'ECONNREFUSED',
        'ETIMEDOUT',
        'ECONNABORTED',
        'EAI_AGAIN',
        'ENOTFOUND',
    ])('сетевой сбой %s повторяется', async code => {
        post.mockReturnValueOnce(netError(code));
        post.mockReturnValueOnce(of(OK));
        await expect(call()).resolves.toHaveLength(1);
        expect(post).toHaveBeenCalledTimes(2);
    });

    it('отказ после 3 попыток тем же классом ошибки', async () => {
        post.mockReturnValue(netError('ECONNRESET'));
        await expect(call()).rejects.toBeInstanceOf(DadataNetworkError);
        expect(post).toHaveBeenCalledTimes(3);
        expect(warn).toHaveBeenCalledTimes(2);

        post.mockClear();
        post.mockReturnValue(of({ status: 503, data: {} }));
        await expect(call()).rejects.toBeInstanceOf(DadataRequestError);
        expect(post).toHaveBeenCalledTimes(3);

        post.mockClear();
        post.mockReturnValue(of({ status: 429, data: {} }));
        await expect(call()).rejects.toBeInstanceOf(DadataRateLimitError);
        expect(post).toHaveBeenCalledTimes(3);
    });

    it('таймаут повторяется и в итоге остаётся timeout=true', async () => {
        post.mockReturnValue(netError('ECONNABORTED'));
        await expect(call()).rejects.toMatchObject({ timeout: true });
        expect(post).toHaveBeenCalledTimes(3);
    });

    it.each([400, 401, 403, 404, 422])('HTTP %i без повтора', async status => {
        post.mockReturnValue(of({ status, data: {} }));
        await expect(call()).rejects.toBeInstanceOf(
            status === 401 || status === 403
                ? DadataAuthError
                : DadataRequestError,
        );
        expect(post).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('редирект без повтора', async () => {
        post.mockReturnValue(of({ status: 302, data: {} }));
        await expect(call()).rejects.toBeInstanceOf(DadataRequestError);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('неверная форма ответа 2xx без повтора', async () => {
        post.mockReturnValue(of({ status: 200, data: { foo: 1 } }));
        await expect(call()).rejects.toBeInstanceOf(DadataBadResponseError);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('сломанный запрос (ERR_BAD_REQUEST) без повтора', async () => {
        post.mockReturnValue(netError('ERR_BAD_REQUEST'));
        await expect(call()).rejects.toBeInstanceOf(DadataNetworkError);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('Retry-After учитывается, но не дольше 2 с', async () => {
        post.mockReturnValueOnce(
            of({ status: 429, data: {}, headers: { 'retry-after': '1' } }),
        );
        post.mockReturnValueOnce(
            of({ status: 429, data: {}, headers: { 'retry-after': '120' } }),
        );
        post.mockReturnValueOnce(of(OK));
        await call();
        expect(clock.sleeps).toEqual([1000, 2000]);
    });

    it('мусорный Retry-After заменяется обычной паузой', async () => {
        post.mockReturnValueOnce(
            of({ status: 429, data: {}, headers: { 'retry-after': 'soon' } }),
        );
        post.mockReturnValueOnce(of(OK));
        await call();
        expect(clock.sleeps).toEqual([300]);
    });

    it('таймаут попытки 4 с; бюджет сокращает таймаут последней попытки', async () => {
        const timeouts: number[] = [];
        post.mockImplementation(
            (_url: string, _body: object, config: { timeout: number }) => {
                timeouts.push(config.timeout);
                clock.advance(config.timeout);
                return netError('ETIMEDOUT');
            },
        );
        await expect(call()).rejects.toBeInstanceOf(DadataNetworkError);
        // 4000 + 300 + 4000 + 900 + остаток бюджета 11000-9200
        expect(timeouts).toEqual([4000, 4000, 1800]);
    });

    it('не хватает бюджета на попытку — повтор не начинается', async () => {
        post.mockImplementation(() => {
            clock.advance(10_500);
            return netError('ECONNRESET');
        });
        await expect(call()).rejects.toBeInstanceOf(DadataNetworkError);
        expect(post).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('в логе повтора нет ключа и тела запроса', async () => {
        post.mockReturnValueOnce(of({ status: 503, data: {} }));
        post.mockReturnValueOnce(of(OK));
        await call();
        const line = String((warn.mock.calls as unknown[][])[0][0]);
        expect(line).toContain('findById/party');
        expect(line).toContain('попытка 2 из 3');
        expect(line).toContain('HTTP 503');
        expect(line).not.toContain('SECRET-KEY');
        expect(line).not.toContain('7719402047');
    });
});
