import { RedisService } from '@/core/redis/redis.service';
import { DATA_IMPORT_STATUS } from '../../constants/data-import.const';
import { DataImportSessionStore } from '../../session/data-import-session.store';
import { DataImportWriteStore } from '../../session/data-import-write.store';
import { DataImportSession } from '../../session/data-import-session.types';

/** Redis в памяти: только то, чем пользуется хранилище загрузок. */
export class FakeRedis {
    readonly data = new Map<string, string | Buffer>();
    readonly ttl = new Map<string, number>();

    get(key: string): Promise<string | null> {
        const value = this.data.get(key);
        if (value === undefined) return Promise.resolve(null);
        return Promise.resolve(
            Buffer.isBuffer(value) ? value.toString('utf8') : value,
        );
    }

    getBuffer(key: string): Promise<Buffer | null> {
        const value = this.data.get(key);
        if (value === undefined) return Promise.resolve(null);
        return Promise.resolve(
            Buffer.isBuffer(value) ? value : Buffer.from(value),
        );
    }

    set(
        key: string,
        value: string | Buffer,
        _mode?: 'EX',
        seconds?: number,
    ): Promise<'OK'> {
        this.data.set(key, value);
        if (seconds) this.ttl.set(key, seconds);
        return Promise.resolve('OK');
    }

    del(key: string): Promise<number> {
        this.hashes.delete(key);
        this.zsets.delete(key);
        return Promise.resolve(this.data.delete(key) ? 1 : 0);
    }

    readonly hashes = new Map<string, Map<string, string>>();
    readonly zsets = new Map<string, Map<string, number>>();

    expire(key: string, seconds: number): Promise<number> {
        this.ttl.set(key, seconds);
        return Promise.resolve(1);
    }

    hset(key: string, ...flat: string[]): Promise<number> {
        const hash = this.hashes.get(key) ?? new Map<string, string>();
        for (let i = 0; i < flat.length; i += 2) hash.set(flat[i], flat[i + 1]);
        this.hashes.set(key, hash);
        return Promise.resolve(flat.length / 2);
    }

    hgetall(key: string): Promise<Record<string, string>> {
        return Promise.resolve(
            Object.fromEntries(this.hashes.get(key) ?? new Map()),
        );
    }

    zadd(key: string, score: number, member: string): Promise<number> {
        const set = this.zsets.get(key) ?? new Map<string, number>();
        set.set(member, score);
        this.zsets.set(key, set);
        return Promise.resolve(1);
    }

    zrevrange(key: string, start: number, stop: number): Promise<string[]> {
        const members = [...(this.zsets.get(key) ?? new Map<string, number>())]
            .sort((a, b) => b[1] - a[1])
            .map(([member]) => member);
        return Promise.resolve(members.slice(start, stop + 1));
    }

    zrem(key: string, ...members: string[]): Promise<number> {
        const set = this.zsets.get(key);
        members.forEach(member => set?.delete(member));
        return Promise.resolve(members.length);
    }
}

export const makeStore = (
    redis = new FakeRedis(),
): {
    store: DataImportSessionStore;
    writeStore: DataImportWriteStore;
    redis: FakeRedis;
} => {
    const service = { getClient: () => redis } as unknown as RedisService;
    const store = new DataImportSessionStore(service);
    return {
        redis,
        store,
        writeStore: new DataImportWriteStore(service, store),
    };
};

export const DOMAIN = 'april.bitrix24.ru';

export const makeSession = (
    patch: Partial<DataImportSession> = {},
): DataImportSession => ({
    importId: 'imp1',
    domain: DOMAIN,
    createdByUserId: '10',
    fileName: 'clients.csv',
    fileSize: 100,
    fileSha256: 'sha',
    createdAt: '2026-12-11T09:00:00.000Z',
    totals: { rows: 2, companies: 2, contacts: 1 },
    status: DATA_IMPORT_STATUS.uploaded,
    updatedAt: '2026-12-11T09:00:00.000Z',
    duplicatesStartedByUserId: null,
    runId: null,
    duplicates: null,
    error: null,
    ...patch,
});
