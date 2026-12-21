import * as jwt from 'jsonwebtoken';
import { GOOGLE_SHEETS_ERROR } from '../constants/google-sheets.const';
import { GoogleSheetsError } from '../lib/google-sheets.error';
import { GoogleAccessTokenService } from '../services/google-access-token.service';
import {
    fakeEnv,
    jsonResponse,
    TEST_TOKEN_URI,
    testKey,
    testRsaPair,
} from './google-sheets.fixture';

const pair = testRsaPair();

const setup = (responses: Response[]) => {
    const env = fakeEnv();
    let index = 0;
    const egress = {
        fetch: jest.fn((url: string, init?: RequestInit) => {
            void url;
            void init;
            return Promise.resolve(
                responses[Math.min(index++, responses.length - 1)].clone(),
            );
        }),
        isProxied: jest.fn(() => false),
    };
    const keys = {
        read: jest.fn(() => Promise.resolve(testKey(pair.privateKey))),
    };
    const service = new GoogleAccessTokenService(
        keys as never,
        egress as never,
        env,
    );
    return { service, egress, env };
};

const ok = (token: string) =>
    jsonResponse(200, {
        access_token: token,
        expires_in: 3600,
        token_type: 'Bearer',
    });

describe('GoogleAccessTokenService', () => {
    it('обмен JWT на токен: grant jwt-bearer, тело формы на token_uri', async () => {
        const { service, egress } = setup([ok('t-1')]);
        expect(await service.accessToken()).toBe('t-1');
        const [url, init] = egress.fetch.mock.calls[0];
        expect(url).toBe(TEST_TOKEN_URI);
        expect(init?.headers).toEqual({
            'Content-Type': 'application/x-www-form-urlencoded',
        });
        const form = new URLSearchParams(init?.body as string);
        expect(form.get('grant_type')).toBe(
            'urn:ietf:params:oauth:grant-type:jwt-bearer',
        );
        const assertion = form.get('assertion') ?? '';
        expect(
            jwt.verify(assertion, pair.publicKey, { ignoreExpiration: true }),
        ).toEqual(expect.objectContaining({ aud: TEST_TOKEN_URI }));
    });

    it('токен держится до expires_in − 120 с, параллельные вызовы делят обмен', async () => {
        const { service, egress, env } = setup([ok('t-1'), ok('t-2')]);
        const [first, second] = await Promise.all([
            service.accessToken(),
            service.accessToken(),
        ]);
        expect([first, second]).toEqual(['t-1', 't-1']);
        env.advance((3600 - 121) * 1000);
        expect(await service.accessToken()).toBe('t-1');
        env.advance(2_000);
        expect(await service.accessToken()).toBe('t-2');
        expect(egress.fetch).toHaveBeenCalledTimes(2);
    });

    it('invalidate — следующий вызов меняет JWT заново', async () => {
        const { service, egress } = setup([ok('t-1'), ok('t-2')]);
        await service.accessToken();
        service.invalidate();
        expect(await service.accessToken()).toBe('t-2');
        expect(egress.fetch).toHaveBeenCalledTimes(2);
    });

    it('invalid_grant — ошибка auth с причиной Google, без повтора', async () => {
        const { service, egress } = setup([
            jsonResponse(400, {
                error: 'invalid_grant',
                error_description: 'Invalid JWT Signature.',
            }),
        ]);
        const error = await service.accessToken().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(GoogleSheetsError);
        expect((error as GoogleSheetsError).code).toBe(
            GOOGLE_SHEETS_ERROR.auth,
        );
        expect((error as GoogleSheetsError).message).toContain('invalid_grant');
        expect(egress.fetch).toHaveBeenCalledTimes(1);
    });

    it.each([
        [
            '503 после повторов',
            503,
            { error: { status: 'UNAVAILABLE' } },
            GOOGLE_SHEETS_ERROR.server,
        ],
        [
            '429 после повторов',
            429,
            { error: 'rate_limit_exceeded' },
            GOOGLE_SHEETS_ERROR.rateLimited,
        ],
        [
            '403 страница прокси без OAuth-тела',
            403,
            '<html>Forbidden</html>',
            GOOGLE_SHEETS_ERROR.network,
        ],
        [
            '401 invalid_client',
            401,
            { error: 'invalid_client' },
            GOOGLE_SHEETS_ERROR.auth,
        ],
        [
            '200 без токена',
            200,
            { token_type: 'Bearer' },
            GOOGLE_SHEETS_ERROR.badResponse,
        ],
    ])(
        'обмен токена: %s — свой код причины, а не «ключ отозван»',
        async (_name, status, body, code) => {
            const response =
                typeof body === 'string'
                    ? new Response(body, { status })
                    : jsonResponse(status, body);
            const { service } = setup([response]);
            const error = await service.accessToken().catch((e: unknown) => e);
            expect((error as GoogleSheetsError).code).toBe(code);
        },
    );
});
