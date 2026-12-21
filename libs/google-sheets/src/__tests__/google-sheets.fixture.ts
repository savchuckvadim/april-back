import { generateKeyPairSync } from 'crypto';
import type { GoogleEnv } from '../lib/google-env';
import type { GoogleServiceAccountKey } from '../types/google-service-account-key.type';

/** Тестовая пара RSA (настоящего ключа в тестах нет). */
export function testRsaPair(): { privateKey: string; publicKey: string } {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    return { privateKey, publicKey };
}

export const TEST_EMAIL = 'april-test@april-test.iam.gserviceaccount.com';
export const TEST_TOKEN_URI = 'https://oauth2.googleapis.com/token';

export const testKey = (privateKey: string): GoogleServiceAccountKey => ({
    type: 'service_account',
    client_email: TEST_EMAIL,
    private_key: privateKey,
    private_key_id: 'kid-1',
    token_uri: TEST_TOKEN_URI,
});

/** Окружение без пауз: часы двигает sleep, паузы копятся в sleeps. */
export function fakeEnv(start = 1_766_300_000_000): GoogleEnv & {
    sleeps: number[];
    advance: (ms: number) => void;
} {
    let now = start;
    const sleeps: number[] = [];
    return {
        sleeps,
        now: () => now,
        sleep: ms => {
            sleeps.push(ms);
            now += ms;
            return Promise.resolve();
        },
        random: () => 0.5,
        advance: ms => {
            now += ms;
        },
    };
}

/** Ответ fetch с JSON-телом. */
export const jsonResponse = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status });
