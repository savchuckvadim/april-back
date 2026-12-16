/**
 * Redis в памяти для зеркала планов: get / set (EX, NX) / del / incr /
 * expire — круги задач (PlanMirrorQueue) и момент первого отказа календаря
 * (PlanMirrorCalendarWaitService). `eval` — закрытие окна календаря после
 * тревоги с той же семантикой, что у его Lua «сравнить и удалить»: ключ
 * удаляется (1), только если в нём прочитанный момент, иначе 0. Каждый
 * метод — jest.fn: тест может уронить любую команду (`mockRejectedValue`).
 */
export function memoryRedis() {
    const store = new Map<string, string>();
    /** TTL ключей в секундах (EX). */
    const ttl = new Map<string, number>();
    const client = {
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        set: jest.fn(
            (
                key: string,
                value: string,
                ...flags: (string | number)[]
            ): Promise<'OK' | null> => {
                if (flags.includes('NX') && store.has(key)) {
                    return Promise.resolve(null);
                }
                store.set(key, value);
                const ex = flags.indexOf('EX');
                if (ex >= 0) ttl.set(key, Number(flags[ex + 1]));
                else ttl.delete(key);
                return Promise.resolve('OK');
            },
        ),
        del: jest.fn((key: string) => {
            ttl.delete(key);
            return Promise.resolve(store.delete(key) ? 1 : 0);
        }),
        incr: jest.fn((key: string) => {
            const next = Number(store.get(key) ?? 0) + 1;
            store.set(key, String(next));
            return Promise.resolve(next);
        }),
        expire: jest.fn().mockResolvedValue(1),
        eval: jest.fn(
            (
                _script: string,
                _numKeys: number,
                key: string,
                expected: string,
            ): Promise<number> => {
                if (store.get(key) !== expected) return Promise.resolve(0);
                store.delete(key);
                ttl.delete(key);
                return Promise.resolve(1);
            },
        ),
    };
    return { store, ttl, client, service: { getClient: () => client } };
}
