import { randomInt } from 'node:crypto';
import type { CabinetTelegramSource } from '../domain/cabinet.constants';

/** Код без похожих символов (0/O, 1/I/L): его иногда вводят руками. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Виды кодов привязки. `own` — человек получает сам в кабинете: короткий,
 * живёт минуты. `invite` — ссылка, которую передаёт администратор April:
 * живёт дни, поэтому длиннее и руками не вводится (`/start` в Telegram
 * принимает до 64 знаков). Виды различаются длиной, ключи в Redis — свои.
 */
const CODE_KINDS = {
    own: { length: 8, keyPrefix: 'cabinet:tg:code:' },
    invite: { length: 24, keyPrefix: 'cabinet:tg:invite:' },
} as const;
export type TelegramCodeKind = keyof typeof CODE_KINDS;

/** Что лежит под кодом: чей это портал и человек. */
export interface StoredTelegramCode {
    portalId: string;
    bitrixUserId: string | null;
    userId: string | null;
    source: CabinetTelegramSource;
}

export interface IssuedTelegramCode {
    code: string;
    /** https://t.me/<бот>?start=<код>; null — Telegram не сообщил имя бота. */
    deepLink: string | null;
    botUsername: string | null;
    expiresAt: string;
}

/** Новый код и его ключ в Redis. */
export function newTelegramCode(kind: TelegramCodeKind): {
    code: string;
    key: string;
} {
    const { length, keyPrefix } = CODE_KINDS[kind];
    const code = Array.from(
        { length },
        () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
    ).join('');
    return { code, key: `${keyPrefix}${code}` };
}

/** Ключ Redis для кода из `/start`; null — на код не похоже. */
export function telegramCodeKey(rawCode: string): string | null {
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(code)) return null;
    const kind = Object.values(CODE_KINDS).find(
        item => item.length === code.length,
    );
    return kind ? `${kind.keyPrefix}${code}` : null;
}

/** Ответ на выпуск кода: сам код, ссылка на бота и срок. */
export function toIssuedCode(
    code: string,
    botUsername: string | null,
    ttlSeconds: number,
): IssuedTelegramCode {
    return {
        code,
        deepLink: botUsername
            ? `https://t.me/${botUsername}?start=${code}`
            : null,
        botUsername,
        expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    };
}

export function parseStoredCode(raw: string): StoredTelegramCode | null {
    try {
        const value = JSON.parse(raw) as Partial<StoredTelegramCode>;
        return typeof value.portalId === 'string' &&
            /^\d+$/.test(value.portalId)
            ? {
                  portalId: value.portalId,
                  bitrixUserId: value.bitrixUserId ?? null,
                  userId: value.userId ?? null,
                  source: value.source ?? 'site',
              }
            : null;
    } catch {
        return null;
    }
}
