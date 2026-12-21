import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { GOOGLE_SHEETS_ERROR } from '../constants/google-sheets.const';
import { GoogleSheetsError } from '../lib/google-sheets.error';
import {
    defaultGoogleKeyPath,
    GoogleServiceAccountKeyReader,
} from '../services/google-service-account-key.reader';
import { TEST_EMAIL, testRsaPair } from './google-sheets.fixture';

/** Битый PEM: переносы потеряны, тело — не ключ (в тексты ошибок не попадает). */
const BROKEN_PEM = '-----BEGIN PRIVATE KEY-----ТЕСТ-----END PRIVATE KEY-----';

const VALID = {
    type: 'service_account',
    client_email: TEST_EMAIL,
    private_key: testRsaPair().privateKey,
    private_key_id: 'kid-1',
    token_uri: 'https://oauth2.googleapis.com/token',
};

const codeOf = async (
    reader: GoogleServiceAccountKeyReader,
): Promise<string> => {
    try {
        await reader.read();
    } catch (error) {
        if (error instanceof GoogleSheetsError) {
            // Содержимое ключа в текст ошибки не попадает.
            expect(error.message).not.toContain('ТЕСТ');
            return error.code;
        }
        throw error;
    }
    return 'ok';
};

describe('GoogleServiceAccountKeyReader', () => {
    let dir: string;
    let file: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'google-key-'));
        file = path.join(dir, 'google-sheets.json');
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('путь по умолчанию — keys/google-sheets.json от рабочей папки', () => {
        expect(defaultGoogleKeyPath()).toBe(
            path.join(process.cwd(), 'keys', 'google-sheets.json'),
        );
    });

    it('файла нет — keyMissing; в админку — «ключа нет», без исключения', async () => {
        const reader = new GoogleServiceAccountKeyReader(file);
        expect(await codeOf(reader)).toBe(GOOGLE_SHEETS_ERROR.keyMissing);
        expect(await reader.info()).toEqual({
            present: false,
            clientEmail: null,
            problem: null,
        });
    });

    it.each([
        ['не JSON', '{ключ'],
        [
            'не служебная учётная запись',
            JSON.stringify({ ...VALID, type: 'user' }),
        ],
        ['нет поля', JSON.stringify({ ...VALID, private_key: '' })],
        [
            'закрытый ключ не читается (битый PEM)',
            JSON.stringify({ ...VALID, private_key: BROKEN_PEM }),
        ],
        [
            'token_uri не https',
            JSON.stringify({ ...VALID, token_uri: 'http://x' }),
        ],
    ])('%s — keyInvalid', async (_name, content) => {
        writeFileSync(file, content);
        const reader = new GoogleServiceAccountKeyReader(file);
        expect(await codeOf(reader)).toBe(GOOGLE_SHEETS_ERROR.keyInvalid);
        const info = await reader.info();
        expect(info.present).toBe(true);
        expect(info.clientEmail).toBeNull();
        expect(info.problem).toContain('повреждён');
    });

    it('годный ключ читается; наружу — только адрес', async () => {
        writeFileSync(file, JSON.stringify(VALID));
        const reader = new GoogleServiceAccountKeyReader(file);
        expect((await reader.read()).private_key_id).toBe('kid-1');
        expect(await reader.info()).toEqual({
            present: true,
            clientEmail: TEST_EMAIL,
            problem: null,
        });
    });

    it('ключ положили после старта и потом заменили — читается без рестарта', async () => {
        const reader = new GoogleServiceAccountKeyReader(file);
        expect(await codeOf(reader)).toBe(GOOGLE_SHEETS_ERROR.keyMissing);
        writeFileSync(file, JSON.stringify(VALID));
        expect((await reader.read()).private_key_id).toBe('kid-1');
        writeFileSync(
            file,
            JSON.stringify({ ...VALID, private_key_id: 'kid-2' }),
        );
        const later = new Date(Date.now() + 60_000);
        utimesSync(file, later, later);
        expect((await reader.read()).private_key_id).toBe('kid-2');
    });
});
