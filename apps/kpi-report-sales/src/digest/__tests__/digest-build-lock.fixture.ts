/**
 * Замки частей дня в памяти — как SET NX PX у Redis (истекают по TTL), для
 * тестов ожидания и одновременных генераций. Плюс кэш партиций в памяти с
 * get/set и getMany/setMany (как DigestPartitionCacheService).
 */
import type { DigestCacheEntry } from '../cache/digest-partition-cache.service';
import type { DigestBuildWait } from '../constants/digest-build-lock.const';
import type {
    DigestBuildLock,
    DigestBuildLockPort,
} from '../services/digest-build-lock.service';

/** Короткое ожидание для тестов: опрос 5 мс, предел 2 с. */
export const TEST_BUILD_WAIT: DigestBuildWait = { waitMs: 2_000, pollMs: 5 };

interface HeldLock {
    token: string;
    expiresAt: number;
}

export class MemoryBuildLocks implements DigestBuildLockPort {
    readonly held = new Map<string, HeldLock>();
    /** Имена частей, которые удалось взять, по заходам. */
    readonly taken: string[][] = [];
    private seq = 0;

    constructor(private readonly ttlMs = 60_000) {}

    acquire(
        domain: string,
        names: readonly string[],
    ): Promise<DigestBuildLock> {
        const token = `t${++this.seq}`;
        const now = Date.now();
        const own = names.filter(name => {
            const key = `${domain}:${name}`;
            const current = this.held.get(key);
            if (current && current.expiresAt > now) return false;
            this.held.set(key, { token, expiresAt: now + this.ttlMs });
            return true;
        });
        this.taken.push(own);
        return Promise.resolve({
            names: own,
            keys: own.map(name => `${domain}:${name}`),
            token,
        });
    }

    release(lock: DigestBuildLock): Promise<void> {
        for (const key of lock.keys) {
            if (this.held.get(key)?.token === lock.token) this.held.delete(key);
        }
        return Promise.resolve();
    }

    /** Замок части держит «сосед» (значение чужого токена). */
    holdForeign(domain: string, name: string, forMs = 60_000): void {
        this.held.set(`${domain}:${name}`, {
            token: 'neighbour',
            expiresAt: Date.now() + forMs,
        });
    }

    /** Сосед снял замок части. */
    releaseForeign(domain: string, name: string): void {
        this.held.delete(`${domain}:${name}`);
    }
}

/** Кэш партиций дайджеста в памяти (общий для «двух воркеров» теста). */
export function memoryPartitionCache() {
    const store = new Map<string, unknown>();
    return {
        store,
        get: jest.fn(<T>(_domain: string, key: string) =>
            Promise.resolve((store.get(key) as T | undefined) ?? null),
        ),
        set: jest.fn((_domain: string, key: string, data: unknown) => {
            store.set(key, data);
            return Promise.resolve();
        }),
        getMany: jest.fn(<T>(_domain: string, keys: readonly string[]) =>
            Promise.resolve(
                keys.map(key => (store.get(key) as T | undefined) ?? null),
            ),
        ),
        setMany: jest.fn(
            (_domain: string, entries: readonly DigestCacheEntry[]) => {
                for (const entry of entries) store.set(entry.key, entry.data);
                return Promise.resolve();
            },
        ),
    };
}

/** Пауза ответа «Битрикса» — чтобы второй расчёт застал первый в работе. */
export const delay = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));
