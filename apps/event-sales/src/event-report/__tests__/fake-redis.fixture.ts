/**
 * Redis в памяти: ровно те команды, что зовёт гард повторной отправки
 * (EventFlowDuplicateGuardService) — SET NX/EX, GET и два eval-скрипта
 * «продлить/снять, только если замок наш».
 */
export class FakeRedisClient {
    readonly values = new Map<string, string>();
    readonly ttl = new Map<string, number>();
    failing = false;

    set(
        key: string,
        value: string,
        _ex: 'EX',
        ttl: number,
        mode?: 'NX',
    ): Promise<'OK' | null> {
        if (this.failing) return Promise.reject(new Error('redis down'));
        if (mode === 'NX' && this.values.has(key)) return Promise.resolve(null);
        this.values.set(key, value);
        this.ttl.set(key, ttl);
        return Promise.resolve('OK');
    }

    get(key: string): Promise<string | null> {
        if (this.failing) return Promise.reject(new Error('redis down'));
        return Promise.resolve(this.values.get(key) ?? null);
    }

    eval(
        script: string,
        _keys: number,
        key: string,
        owner: string,
        ttl?: string,
    ): Promise<number> {
        if (this.failing) return Promise.reject(new Error('redis down'));
        if (this.values.get(key) !== owner) return Promise.resolve(0);
        if (script.includes('EXPIRE')) {
            this.ttl.set(key, Number(ttl));
        } else {
            this.values.delete(key);
            this.ttl.delete(key);
        }
        return Promise.resolve(1);
    }
}
