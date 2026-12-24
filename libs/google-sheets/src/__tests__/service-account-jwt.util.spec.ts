import * as jwt from 'jsonwebtoken';
import {
    GOOGLE_JWT_LIFETIME_SECONDS,
    GOOGLE_SHEETS_SCOPE,
} from '../constants/google-sheets.const';
import {
    serviceAccountJwtClaims,
    signServiceAccountJwt,
} from '../lib/service-account-jwt.util';
import {
    TEST_EMAIL,
    TEST_TOKEN_URI,
    testKey,
    testRsaPair,
} from './google-sheets.fixture';

describe('JWT служебной учётной записи', () => {
    const pair = testRsaPair();
    const key = testKey(pair.privateKey);
    const now = 1_766_300_000;

    it('поля: iss = адрес, scope таблиц, aud = token_uri, exp = iat + 3600', () => {
        expect(serviceAccountJwtClaims(key, now)).toEqual({
            iss: TEST_EMAIL,
            scope: GOOGLE_SHEETS_SCOPE,
            aud: TEST_TOKEN_URI,
            iat: now,
            exp: now + GOOGLE_JWT_LIFETIME_SECONDS,
        });
    });

    it('подпись RS256 проверяется открытым ключом, kid = private_key_id', () => {
        const token = signServiceAccountJwt(key, now);
        const decoded = jwt.decode(token, { complete: true });
        expect(decoded?.header).toEqual(
            expect.objectContaining({ alg: 'RS256', typ: 'JWT', kid: 'kid-1' }),
        );
        const payload = jwt.verify(token, pair.publicKey, {
            algorithms: ['RS256'],
            audience: TEST_TOKEN_URI,
            issuer: TEST_EMAIL,
            clockTimestamp: now + 10,
        });
        expect(payload).toEqual(
            expect.objectContaining({
                scope: GOOGLE_SHEETS_SCOPE,
                iat: now,
                exp: now + 3600,
            }),
        );
    });

    it('чужой открытый ключ подпись не принимает', () => {
        const token = signServiceAccountJwt(key, now);
        expect(() =>
            jwt.verify(token, testRsaPair().publicKey, {
                algorithms: ['RS256'],
                clockTimestamp: now,
            }),
        ).toThrow();
    });
});
