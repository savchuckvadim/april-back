import type { RedisService } from '@lib/core/redis/redis.service';

/**
 * Redis в памяти — ровно те команды, что зовут журнал, состояние «Дослать
 * KPI» и замок дела: строки с EX/NX, MGET, sorted set (ZADD,
 * ZREMRANGEBYSCORE, ZREVRANGEBYSCORE с LIMIT), EXPIRE и два eval-скрипта
 * замка («продлить/снять, только если наш»).
 */
export class FakeRedis {
    readonly values = new Map<string, string>();
    readonly sets = new Map<string, Map<string, number>>();
    readonly ttl = new Map<string, number>();
    failing = false;

    private guard(): void {
        if (this.failing) throw new Error('redis down');
    }

    set(key: string, value: string, ...args: unknown[]): Promise<'OK' | null> {
        this.guard();
        if (args.includes('NX') && this.values.has(key)) {
            return Promise.resolve(null);
        }
        this.values.set(key, value);
        const ex = args.indexOf('EX');
        if (ex >= 0) this.ttl.set(key, Number(args[ex + 1]));
        return Promise.resolve('OK');
    }

    get(key: string): Promise<string | null> {
        this.guard();
        return Promise.resolve(this.values.get(key) ?? null);
    }

    mget(...keys: string[]): Promise<(string | null)[]> {
        this.guard();
        return Promise.resolve(keys.map(key => this.values.get(key) ?? null));
    }

    zadd(key: string, score: number, member: string): Promise<number> {
        this.guard();
        const set = this.sets.get(key) ?? new Map<string, number>();
        set.set(member, Number(score));
        this.sets.set(key, set);
        return Promise.resolve(1);
    }

    zremrangebyscore(
        key: string,
        _min: string,
        max: number | string,
    ): Promise<number> {
        this.guard();
        const set = this.sets.get(key);
        if (!set) return Promise.resolve(0);
        let removed = 0;
        for (const [member, score] of [...set]) {
            if (score <= Number(max)) {
                set.delete(member);
                removed++;
            }
        }
        return Promise.resolve(removed);
    }

    zrevrangebyscore(
        key: string,
        _max: string,
        min: number | string,
        ...args: unknown[]
    ): Promise<string[]> {
        this.guard();
        const limit = args.indexOf('LIMIT');
        const count = limit >= 0 ? Number(args[limit + 2]) : Infinity;
        const members = [...(this.sets.get(key) ?? new Map<string, number>())]
            .filter(([, score]) => score >= Number(min))
            .sort((a, b) => b[1] - a[1])
            .map(([member]) => member)
            .slice(0, count);
        return Promise.resolve(members);
    }

    expire(key: string, seconds: number): Promise<number> {
        this.guard();
        this.ttl.set(key, seconds);
        return Promise.resolve(1);
    }

    eval(
        script: string,
        _keys: number,
        key: string,
        owner: string,
        ttl?: string,
    ): Promise<number> {
        this.guard();
        if (this.values.get(key) !== owner) return Promise.resolve(0);
        if (script.includes('EXPIRE')) {
            this.ttl.set(key, Number(ttl));
        } else {
            this.values.delete(key);
            this.ttl.delete(key);
        }
        return Promise.resolve(1);
    }

    /** Обёртка RedisService над этим клиентом. */
    asService(): RedisService {
        return { getClient: () => this } as unknown as RedisService;
    }
}
