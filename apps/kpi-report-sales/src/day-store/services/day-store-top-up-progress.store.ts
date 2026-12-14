import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_TOP_UP_PROGRESS_PREFIX,
    DAY_STORE_TOP_UP_PROGRESS_TTL_SECONDS,
} from '../constants/day-store.const';

/** Позиция части правок дочитки: начало окна и последний обработанный ID. */
export interface DayStoreTopUpProgress {
    /** Начало окна правок (момент для TIMESTAMP_X, уже с запасом), ISO. */
    windowFrom: string;
    /** Последний ID, до которого правки окна прочитаны и записаны. */
    lastId: number;
}

const isProgress = (value: unknown): value is DayStoreTopUpProgress => {
    if (typeof value !== 'object' || value === null) return false;
    const { windowFrom, lastId } = value as Record<string, unknown>;
    return typeof windowFrom === 'string' && typeof lastId === 'number';
};

/**
 * Позиция части правок дочитки между запусками (Redis, 7 дней): следующий
 * запуск продолжает окно с последнего ID, а не перечитывает с начала.
 * Ключ потерян или битый — окно сначала (безопасно: запись по разнице).
 */
@Injectable()
export class DayStoreTopUpProgressStore {
    constructor(private readonly redisService: RedisService) {}

    async get(domain: string): Promise<DayStoreTopUpProgress | null> {
        const raw = await this.redisService
            .getClient()
            .get(this.key(domain))
            .catch(() => null);
        if (!raw) return null;
        try {
            const parsed: unknown = JSON.parse(raw);
            return isProgress(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }

    async set(domain: string, progress: DayStoreTopUpProgress): Promise<void> {
        await this.redisService
            .getClient()
            .set(
                this.key(domain),
                JSON.stringify(progress),
                'EX',
                DAY_STORE_TOP_UP_PROGRESS_TTL_SECONDS,
            );
    }

    async clear(domain: string): Promise<void> {
        await this.redisService
            .getClient()
            .del(this.key(domain))
            .catch(() => undefined);
    }

    private key(domain: string): string {
        return `${DAY_STORE_TOP_UP_PROGRESS_PREFIX}:${domain}`;
    }
}
