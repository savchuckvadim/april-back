import { createHash } from 'node:crypto';
import { RedisJsonCache } from '@lib/core/redis/redis-json-cache';
import type { RedisService } from '@lib/core/redis/redis.service';
import {
    RequisitesBankDto,
    RequisitesPartyDto,
} from '../dto/requisites-party.dto';
import {
    REQUISITES_CACHE_PREFIX,
    REQUISITES_EMPTY_TTL_SEC,
    REQUISITES_FOUND_TTL_SEC,
} from './requisites-lookup.const';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Форма записи, которую писала прошлая версия кода, проверяется по каждому элементу. */
const isParty = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.inn === 'string' &&
    typeof value.type === 'string';

const isParties = (value: unknown): value is RequisitesPartyDto[] =>
    Array.isArray(value) && value.every(isParty);

const isBank = (value: unknown): value is RequisitesBankDto | null =>
    value === null || (isRecord(value) && typeof value.bic === 'string');

/**
 * Ключ без значения в открытом виде: ИНН ИП персональные данные, а
 * RedisJsonCache при сбое Redis пишет ключ в лог. Берём 16 знаков sha256.
 */
const hashed = (kind: string, normalized: string): string =>
    `${REQUISITES_CACHE_PREFIX}:${kind}:${createHash('sha256')
        .update(normalized)
        .digest('hex')
        .slice(0, 16)}`;

/** Ключи общие для порталов: реестр публичный, общий кэш бережёт суточный лимит DaData. */
export const partyCacheKey = (
    kind: 'inn' | 'ogrn' | 'inn-kpp',
    value: string,
): string => hashed('party', `${kind}:${value}`);

export const bankCacheKey = (bic: string): string =>
    hashed('bank', `bic:${bic}`);

/**
 * Кэш ответов DaData в Redis. Для одного ключа два экземпляра с разным
 * сроком: найденное живёт сутки, «не найдено» (пустой список, null) час.
 * Экземпляры не пересекаются: чтение всегда идёт через «найденный»
 * (форма записи у обоих одинакова), запись выбирает срок по содержимому, а
 * разные имена нужны только строкам лога RedisJsonCache. Банки и
 * организации лежат под разными префиксами ключа. Сбой Redis кэш не
 * замечает: RedisJsonCache пишет warn и отдаёт «записи нет».
 */
export class RequisitesCache {
    private readonly foundParties: RedisJsonCache<RequisitesPartyDto[]>;
    private readonly emptyParties: RedisJsonCache<RequisitesPartyDto[]>;
    private readonly foundBank: RedisJsonCache<RequisitesBankDto | null>;
    private readonly emptyBank: RedisJsonCache<RequisitesBankDto | null>;

    constructor(redis: RedisService | undefined) {
        this.foundParties = new RedisJsonCache(redis, {
            name: 'requisites-party',
            ttlSec: REQUISITES_FOUND_TTL_SEC,
            guard: isParties,
        });
        this.emptyParties = new RedisJsonCache(redis, {
            name: 'requisites-party-empty',
            ttlSec: REQUISITES_EMPTY_TTL_SEC,
            guard: isParties,
        });
        this.foundBank = new RedisJsonCache(redis, {
            name: 'requisites-bank',
            ttlSec: REQUISITES_FOUND_TTL_SEC,
            guard: isBank,
        });
        this.emptyBank = new RedisJsonCache(redis, {
            name: 'requisites-bank-empty',
            ttlSec: REQUISITES_EMPTY_TTL_SEC,
            guard: isBank,
        });
    }

    getParties(key: string): Promise<RequisitesPartyDto[] | undefined> {
        return this.foundParties.get(key);
    }

    async setParties(key: string, items: RequisitesPartyDto[]): Promise<void> {
        const cache = items.length ? this.foundParties : this.emptyParties;
        await cache.set(key, items);
    }

    /** undefined: записи нет; null: в кэше лежит «банк не найден». */
    getBank(key: string): Promise<RequisitesBankDto | null | undefined> {
        return this.foundBank.get(key);
    }

    async setBank(key: string, bank: RequisitesBankDto | null): Promise<void> {
        const cache = bank ? this.foundBank : this.emptyBank;
        await cache.set(key, bank);
    }
}
