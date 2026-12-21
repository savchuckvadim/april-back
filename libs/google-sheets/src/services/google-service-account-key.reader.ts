import { createPrivateKey } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
    GOOGLE_SERVICE_ACCOUNT_TYPE,
    GOOGLE_SHEETS_ERROR,
    GOOGLE_SHEETS_KEY_DIR,
    GOOGLE_SHEETS_KEY_FILE,
    GOOGLE_SHEETS_KEY_PATH,
} from '../constants/google-sheets.const';
import {
    GoogleSheetsError,
    isGoogleSheetsError,
} from '../lib/google-sheets.error';
import type {
    GoogleServiceAccountInfo,
    GoogleServiceAccountKey,
} from '../types/google-service-account-key.type';

/** Путь ключа по умолчанию: `<рабочая папка процесса>/keys/google-sheets.json`. */
export const defaultGoogleKeyPath = (): string =>
    path.join(process.cwd(), GOOGLE_SHEETS_KEY_DIR, GOOGLE_SHEETS_KEY_FILE);

const KEY_FIELDS = [
    'client_email',
    'private_key',
    'private_key_id',
    'token_uri',
] as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isHttpsUrl = (value: string): boolean => {
    try {
        return new URL(value).protocol === 'https:';
    } catch {
        return false;
    }
};

function parseJson(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        throw new GoogleSheetsError(
            GOOGLE_SHEETS_ERROR.keyInvalid,
            'Ключ Google повреждён: файл не разбирается как JSON.',
        );
    }
}

function stringField(record: Record<string, unknown>, field: string): string {
    const value = record[field];
    return typeof value === 'string' ? value : '';
}

/**
 * Закрытый ключ читается как RSA (ревью 21.12, transport#2): битый PEM
 * (потерянные переносы, обрезка при копировании) — «ключ повреждён» сразу,
 * а не «неизвестная ошибка» при подписи. Текст ключа в ошибку не попадает.
 */
function assertRsaPrivateKey(pem: string): void {
    let type: string | undefined;
    try {
        type = createPrivateKey(pem).asymmetricKeyType;
    } catch {
        type = undefined;
    }
    if (type !== 'rsa') {
        throw new GoogleSheetsError(
            GOOGLE_SHEETS_ERROR.keyInvalid,
            'Ключ Google повреждён: закрытый ключ не читается.',
        );
    }
}

/** JSON ключа → ключ; чего-то нет — «ключ повреждён» (без содержимого). */
export function parseServiceAccountKey(raw: string): GoogleServiceAccountKey {
    const parsed = parseJson(raw);
    if (!isObject(parsed) || parsed.type !== GOOGLE_SERVICE_ACCOUNT_TYPE) {
        throw new GoogleSheetsError(
            GOOGLE_SHEETS_ERROR.keyInvalid,
            'Ключ Google повреждён: это не ключ служебной учётной записи.',
        );
    }
    const record: Record<string, unknown> = parsed;
    const missing = KEY_FIELDS.filter(field => !stringField(record, field));
    if (missing.length) {
        throw new GoogleSheetsError(
            GOOGLE_SHEETS_ERROR.keyInvalid,
            `Ключ Google повреждён: нет полей ${missing.join(', ')}.`,
        );
    }
    const key: GoogleServiceAccountKey = {
        type: GOOGLE_SERVICE_ACCOUNT_TYPE,
        client_email: stringField(record, 'client_email'),
        private_key: stringField(record, 'private_key'),
        private_key_id: stringField(record, 'private_key_id'),
        token_uri: stringField(record, 'token_uri'),
    };
    assertRsaPrivateKey(key.private_key);
    if (!isHttpsUrl(key.token_uri)) {
        throw new GoogleSheetsError(
            GOOGLE_SHEETS_ERROR.keyInvalid,
            'Ключ Google повреждён: адрес выдачи токена не https.',
        );
    }
    return key;
}

/**
 * Ключ служебной учётной записи Google. Читается ЛЕНИВО — при первом
 * обращении, а не при старте (приложение без ключа стартует, а проверка
 * доступа отвечает «ключа на сервере нет»), и перечитывается при смене
 * файла (момент изменения): положить ключ можно без рестарта. Содержимое
 * в журнал и наружу не уходит — только адрес учётной записи.
 */
@Injectable()
export class GoogleServiceAccountKeyReader {
    private readonly keyPath: string;
    private cached: { mtimeMs: number; key: GoogleServiceAccountKey } | null =
        null;

    constructor(@Optional() @Inject(GOOGLE_SHEETS_KEY_PATH) keyPath?: string) {
        this.keyPath = keyPath ?? defaultGoogleKeyPath();
    }

    /** Ключ; нет файла — keyMissing, не разбирается — keyInvalid. */
    async read(): Promise<GoogleServiceAccountKey> {
        let mtimeMs: number;
        try {
            mtimeMs = (await fs.stat(this.keyPath)).mtimeMs;
        } catch {
            this.cached = null;
            throw new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.keyMissing,
                `Ключа Google на сервере нет (${GOOGLE_SHEETS_KEY_DIR}/${GOOGLE_SHEETS_KEY_FILE}).`,
            );
        }
        if (this.cached?.mtimeMs === mtimeMs) return this.cached.key;
        let raw: string;
        try {
            raw = await fs.readFile(this.keyPath, 'utf8');
        } catch {
            throw new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.keyInvalid,
                'Ключ Google повреждён: файл не читается.',
            );
        }
        const key = parseServiceAccountKey(raw);
        this.cached = { mtimeMs, key };
        return key;
    }

    /** Для админки: есть ли ключ и адрес учётной записи; никогда не бросает. */
    async info(): Promise<GoogleServiceAccountInfo> {
        try {
            const key = await this.read();
            return {
                present: true,
                clientEmail: key.client_email,
                problem: null,
            };
        } catch (error) {
            if (
                isGoogleSheetsError(error) &&
                error.code === GOOGLE_SHEETS_ERROR.keyMissing
            ) {
                return { present: false, clientEmail: null, problem: null };
            }
            return {
                present: true,
                clientEmail: null,
                problem: error instanceof Error ? error.message : String(error),
            };
        }
    }
}
