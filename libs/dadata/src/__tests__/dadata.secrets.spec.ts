import { HttpService } from '@nestjs/axios';
import {
    AxiosError,
    AxiosHeaders,
    type InternalAxiosRequestConfig,
} from 'axios';
import { of, throwError } from 'rxjs';
import { inspect } from 'util';
import { DADATA_ENDPOINTS } from '../dadata.constants';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataError,
    DadataKeyNotConfiguredError,
    DadataRateLimitError,
    DadataRequestError,
    DadataValidationError,
} from '../dadata.errors';
import { DadataHttpTransport } from '../dadata-http.transport';
import { DadataSettingsService } from '../dadata-settings.service';

const KEY = 'SECRET-KEY-123';

/** Ошибка axios, какой её отдаёт сеть: в config и request сидит ключ. */
function leakyAxiosError(code: string): AxiosError {
    const config = {
        headers: new AxiosHeaders({ Authorization: `Token ${KEY}` }),
    } as InternalAxiosRequestConfig;
    return new AxiosError(`connect ${code}`, code, config, {
        _header: `POST /x\r\nAuthorization: Token ${KEY}\r\n`,
    });
}

function expectNoKey(error: unknown): void {
    expect(error).toBeInstanceOf(DadataError);
    expect(inspect(error, { depth: 10 })).not.toContain(KEY);
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect((error as Error).message).not.toContain(KEY);
}

describe('ошибки DaData не несут ключ', () => {
    let post: jest.Mock;
    let transport: DadataHttpTransport;

    beforeEach(() => {
        post = jest.fn();
        transport = new DadataHttpTransport(
            { post } as unknown as HttpService,
            {
                getCredentials: jest
                    .fn()
                    .mockResolvedValue({ apiKey: KEY, secretKey: null }),
            } as unknown as DadataSettingsService,
        );
    });

    it('сама проверка чувствительна: сырая ошибка axios ключ содержит', () => {
        expect(inspect(leakyAxiosError('ECONNRESET'), { depth: 10 })).toContain(
            KEY,
        );
    });

    it.each(['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED'])(
        'сетевая ошибка %s: ни в inspect, ни в JSON, ни в message нет ключа',
        async code => {
            post.mockReturnValue(throwError(() => leakyAxiosError(code)));
            const error = await transport
                .post(DADATA_ENDPOINTS.findParty, {})
                .catch((e: unknown) => e);
            expectNoKey(error);
            expect((error as Error).cause).toMatchObject({ code });
        },
    );

    it.each([401, 403, 429, 400, 500, 302])(
        'HTTP %i: ключа в ошибке нет',
        async status => {
            post.mockReturnValue(of({ status, data: { echo: KEY } }));
            const error = await transport
                .post(DADATA_ENDPOINTS.findParty, {})
                .catch((e: unknown) => e);
            expectNoKey(error);
        },
    );

    it('ответ не по контракту и остальные классы: ключа нет', async () => {
        post.mockReturnValue(of({ status: 200, data: 'oops' }));
        const bad = await transport
            .post(DADATA_ENDPOINTS.findParty, {})
            .catch((e: unknown) => e);
        expect(bad).toBeInstanceOf(DadataBadResponseError);
        for (const error of [
            bad,
            new DadataAuthError(401),
            new DadataRateLimitError(),
            new DadataRequestError(500),
            new DadataKeyNotConfiguredError(),
            new DadataValidationError('плохой ИНН'),
        ]) {
            expectNoKey(error);
        }
    });
});
