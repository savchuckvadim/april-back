import { Logger } from '@nestjs/common';
import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import { AprilConnectHttpTransport } from '../april-connect-http.transport';
import {
    AprilConnectAuthError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    AprilConnectValidationError,
} from '../april-connect.errors';
import { fakeRuntime } from './retry.fakes';

const OK = { status: 200, data: { items: [] } };
const netError = (code: string) =>
    throwError(() => new AxiosError('boom', code));

describe('AprilConnectHttpTransport: повторы (сервер идемпотентен по external_id)', () => {
    let post: jest.Mock;
    let warn: jest.SpyInstance;
    let clock: ReturnType<typeof fakeRuntime>;
    let transport: AprilConnectHttpTransport;

    beforeEach(() => {
        post = jest.fn();
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        clock = fakeRuntime();
        transport = new AprilConnectHttpTransport(
            { post } as never,
            {
                getCredentials: jest.fn().mockResolvedValue({
                    baseUrl: 'https://april-garant.ru',
                    apiKey: 'SECRET-KEY',
                }),
            } as never,
            clock.runtime,
        );
    });
    afterEach(() => warn.mockRestore());

    const call = () =>
        transport.post('/api/pay/links/batch', {
            items: [{ external_id: 'inv-1', customer_email: 'a@b.ru' }],
        });

    it.each([500, 502, 503, 429])(
        'HTTP %i, затем успех — результат со 2-й попытки',
        async status => {
            post.mockReturnValueOnce(of({ status, data: {} }));
            post.mockReturnValueOnce(of(OK));
            await expect(call()).resolves.toEqual({ items: [] });
            expect(post).toHaveBeenCalledTimes(2);
            expect(warn).toHaveBeenCalledTimes(1);
        },
    );

    it.each([
        'ECONNRESET',
        'ECONNREFUSED',
        'ETIMEDOUT',
        'ECONNABORTED',
        'EAI_AGAIN',
        'ENOTFOUND',
    ])('сетевой сбой %s повторяется, паузы около 300 и 900 мс', async code => {
        post.mockReturnValueOnce(netError(code));
        post.mockReturnValueOnce(netError(code));
        post.mockReturnValueOnce(of(OK));
        await expect(call()).resolves.toEqual({ items: [] });
        expect(post).toHaveBeenCalledTimes(3);
        expect(clock.sleeps).toEqual([300, 900]);
    });

    it('отказ после 3 попыток тем же классом ошибки', async () => {
        post.mockReturnValue(netError('ECONNRESET'));
        await expect(call()).rejects.toBeInstanceOf(AprilConnectNetworkError);
        expect(post).toHaveBeenCalledTimes(3);

        post.mockClear();
        post.mockReturnValue(of({ status: 503, data: {} }));
        const error: unknown = await call().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AprilConnectRequestError);
        expect((error as AprilConnectRequestError).httpStatus).toBe(503);
        expect(post).toHaveBeenCalledTimes(3);
    });

    it('таймаут повторяется и в итоге остаётся timeout=true', async () => {
        post.mockReturnValue(netError('ECONNABORTED'));
        await expect(call()).rejects.toMatchObject({ timeout: true });
        expect(post).toHaveBeenCalledTimes(3);
    });

    it.each([400, 401, 403, 404, 409, 422])(
        'HTTP %i без повтора',
        async status => {
            post.mockReturnValue(of({ status, data: {} }));
            const error: unknown = await call().catch((e: unknown) => e);
            expect(error).toBeInstanceOf(
                status === 401 || status === 403
                    ? AprilConnectAuthError
                    : status === 422
                      ? AprilConnectValidationError
                      : AprilConnectRequestError,
            );
            expect(post).toHaveBeenCalledTimes(1);
            expect(warn).not.toHaveBeenCalled();
        },
    );

    it('редирект без повтора', async () => {
        post.mockReturnValue(of({ status: 307, data: {} }));
        await expect(call()).rejects.toBeInstanceOf(AprilConnectRequestError);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('Retry-After учитывается, но не дольше 2 с', async () => {
        post.mockReturnValueOnce(
            of({ status: 429, data: {}, headers: { 'retry-after': '1' } }),
        );
        post.mockReturnValueOnce(
            of({ status: 503, data: {}, headers: { 'retry-after': '90' } }),
        );
        post.mockReturnValueOnce(of(OK));
        await call();
        expect(clock.sleeps).toEqual([1000, 2000]);
    });

    it('таймаут попытки 8 с; бюджет сокращает таймаут второй попытки и не даёт третьей', async () => {
        const timeouts: number[] = [];
        post.mockImplementation(
            (_url: string, _body: object, config: { timeout: number }) => {
                timeouts.push(config.timeout);
                clock.advance(config.timeout);
                return netError('ETIMEDOUT');
            },
        );
        await expect(call()).rejects.toBeInstanceOf(AprilConnectNetworkError);
        // 8000 + 300, затем остаток бюджета 15000-8300; на третью попытку бюджета нет
        expect(timeouts).toEqual([8000, 6700]);
    });

    it('не хватает бюджета на попытку — повтор не начинается', async () => {
        post.mockImplementation(() => {
            clock.advance(24_000);
            return netError('ECONNRESET');
        });
        await expect(call()).rejects.toBeInstanceOf(AprilConnectNetworkError);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('в логе повтора нет ключа, тела и адреса электронной почты', async () => {
        post.mockReturnValueOnce(of({ status: 502, data: {} }));
        post.mockReturnValueOnce(of(OK));
        await call();
        const line = String((warn.mock.calls as unknown[][])[0][0]);
        expect(line).toContain('/api/pay/links/batch');
        expect(line).toContain('попытка 2 из 3');
        expect(line).toContain('HTTP 502');
        expect(line).not.toContain('SECRET-KEY');
        expect(line).not.toContain('a@b.ru');
        expect(line).not.toContain('inv-1');
    });
});
