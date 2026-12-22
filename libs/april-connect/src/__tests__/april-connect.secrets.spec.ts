import {
    AxiosError,
    AxiosHeaders,
    type InternalAxiosRequestConfig,
} from 'axios';
import { of, throwError } from 'rxjs';
import { inspect } from 'util';
import {
    AprilConnectAuthError,
    AprilConnectBadResponseError,
    AprilConnectEmptyRequestError,
    AprilConnectError,
    AprilConnectInsecureBaseUrlError,
    AprilConnectInvalidItemError,
    AprilConnectKeyNotConfiguredError,
    AprilConnectRequestError,
    AprilConnectValidationError,
} from '../april-connect.errors';
import { AprilConnectHttpTransport } from '../april-connect-http.transport';

const KEY = 'SECRET-KEY-123';

/** Ошибка axios, какой её отдаёт сеть: в config и request сидит ключ. */
function leakyAxiosError(code: string): AxiosError {
    const config = {
        headers: new AxiosHeaders({ 'X-API-Key': KEY }),
    } as InternalAxiosRequestConfig;
    return new AxiosError(`connect ${code}`, code, config, {
        _header: `POST /x\r\nX-API-Key: ${KEY}\r\n`,
    });
}

function expectNoKey(error: unknown): void {
    expect(error).toBeInstanceOf(AprilConnectError);
    expect(inspect(error, { depth: 10 })).not.toContain(KEY);
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect((error as Error).message).not.toContain(KEY);
}

describe('ошибки сервера оплат не несут ключ', () => {
    const setup = (reply: { status: number; data?: unknown } | Error) => {
        const post = jest.fn(() =>
            reply instanceof Error ? throwError(() => reply) : of(reply),
        );
        const transport = new AprilConnectHttpTransport(
            { post } as never,
            {
                getCredentials: () =>
                    Promise.resolve({
                        baseUrl: 'https://april-garant.ru',
                        apiKey: KEY,
                    }),
            } as never,
        );
        return transport;
    };

    it('сама проверка чувствительна: сырая ошибка axios ключ содержит', () => {
        expect(inspect(leakyAxiosError('ECONNRESET'), { depth: 10 })).toContain(
            KEY,
        );
    });

    it.each(['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED'])(
        'сетевая ошибка %s: ни в inspect, ни в JSON, ни в message нет ключа',
        async code => {
            const error = await setup(leakyAxiosError(code))
                .post('/x', {})
                .catch((e: unknown) => e);
            expectNoKey(error);
            expect((error as Error).cause).toMatchObject({ code });
        },
    );

    it.each([401, 403, 422, 400, 409, 500, 307])(
        'HTTP %i: ключа в ошибке нет, даже если сервер вернул его в теле',
        async status => {
            const error = await setup({
                status,
                data: { detail: 'plain', echo: KEY },
            })
                .post('/x', {})
                .catch((e: unknown) => e);
            expectNoKey(error);
        },
    );

    it.each([400, 409, 500, 307])(
        'HTTP %i: ключ в detail на границе обреза 300 не уходит в ошибку и началом',
        async status => {
            const error = await setup({
                status,
                data: { detail: `${'x'.repeat(295)}${KEY}` },
            })
                .post('/x', {})
                .catch((e: unknown) => e);
            expectNoKey(error);
            expect((error as Error).message).not.toContain(KEY.slice(0, 4));
            expect((error as AprilConnectRequestError).detail).toBe(
                `${'x'.repeat(295)}***`,
            );
        },
    );

    it('HTTP 422: ключ в msg и loc вычищен', async () => {
        const error = await setup({
            status: 422,
            data: {
                detail: [
                    { loc: ['body', KEY], msg: `bad ${KEY}`, type: 'x' },
                    `строкой ${KEY}`,
                ],
            },
        })
            .post('/x', {})
            .catch((e: unknown) => e);
        expectNoKey(error);
        expect((error as AprilConnectValidationError).issues).toEqual([
            { loc: ['body', '***'], msg: 'bad ***', type: 'x' },
            { loc: [], msg: 'строкой ***', type: '' },
        ]);
    });

    it('остальные классы ошибок: ключа нет', () => {
        for (const error of [
            new AprilConnectAuthError(401),
            new AprilConnectRequestError(500, 'text'),
            new AprilConnectValidationError([]),
            new AprilConnectBadResponseError('нет items'),
            new AprilConnectKeyNotConfiguredError(),
            new AprilConnectEmptyRequestError(),
            new AprilConnectInsecureBaseUrlError('http'),
            new AprilConnectInvalidItemError(0, 'amount', 'мало', 'inv-1'),
        ]) {
            expectNoKey(error);
        }
    });
});
