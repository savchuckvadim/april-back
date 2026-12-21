import type { RedisService } from '@lib/core/redis/redis.service';
import {
    KPI_LIST_ROW_LOCK_RELEASE_SCRIPT,
    KPI_LIST_ROW_LOCK_RENEW_SCRIPT,
} from '../services/kpi-list-row-lock.service';

/**
 * Redis в памяти для замка строки: SET NX, GET и два Lua-скрипта замка
 * (продление и снятие только своего ключа). TTL не отсчитывается — истечение
 * изображается удалением или подменой ключа.
 */
export class FakeLockRedis {
    readonly store = new Map<string, string>();
    readonly ttls = new Map<string, number>();
    down = false;

    asService(): RedisService {
        return this as unknown as RedisService;
    }

    getClient() {
        return {
            set: (key: string, value: string, _px: string, ttl: number) => {
                if (this.down) return Promise.reject(new Error('redis down'));
                if (this.store.has(key)) return Promise.resolve(null);
                this.store.set(key, value);
                this.ttls.set(key, ttl);
                return Promise.resolve('OK');
            },
            eval: (
                script: string,
                _keys: number,
                key: string,
                token: string,
                ttl?: string,
            ) => {
                if (this.down) return Promise.reject(new Error('redis down'));
                if (this.store.get(key) !== token) return Promise.resolve(0);
                if (script === KPI_LIST_ROW_LOCK_RENEW_SCRIPT) {
                    this.ttls.set(key, Number(ttl));
                    return Promise.resolve(1);
                }
                if (script === KPI_LIST_ROW_LOCK_RELEASE_SCRIPT) {
                    this.store.delete(key);
                    return Promise.resolve(1);
                }
                return Promise.reject(new Error('неизвестный скрипт'));
            },
        };
    }
}
