import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_TOP_UP_PROGRESS_PREFIX,
    DAY_STORE_TOP_UP_PROGRESS_TTL_SECONDS,
    DAY_STORE_TOP_UP_ZONE,
    type DayStoreTopUpZone,
} from '../constants/day-store.const';

/** Позиция окна правок дочитки между запусками. */
export interface DayStoreTopUpProgress {
    /** Курсор (ISO), от которого начато окно: другой курсор — позиция чужая. */
    cursor: string;
    /** Начало окна правок (момент для TIMESTAMP_X, уже с запасом), ISO. */
    windowFrom: string;
    /**
     * Начало ПЕРВОГО запуска окна, ISO: окно закрыто — строка `topup`
     * пишется с этим моментом, чтобы правки записей с ID до позиции,
     * сделанные между запусками, попали в следующее окно.
     */
    windowStartedAt: string;
    /** Последний ID, до которого правки окна прочитаны и записаны. */
    lastId: number;
    /**
     * Чей пояс задал запас окна (для журнала); позиция до 16.12 — без него
     * (окно с запасом 6 часов, «не известен»).
     */
    zone?: DayStoreTopUpZone;
}

const TOP_UP_ZONES: ReadonlySet<unknown> = new Set(
    Object.values(DAY_STORE_TOP_UP_ZONE),
);

const isProgress = (value: unknown): value is DayStoreTopUpProgress => {
    if (typeof value !== 'object' || value === null) return false;
    const { cursor, windowFrom, windowStartedAt, lastId, zone } =
        value as Record<string, unknown>;
    return (
        typeof cursor === 'string' &&
        typeof windowFrom === 'string' &&
        typeof windowStartedAt === 'string' &&
        typeof lastId === 'number' &&
        (zone === undefined || TOP_UP_ZONES.has(zone))
    );
};

/**
 * Позиция окна правок дочитки между запусками (Redis, 7 дней): следующий
 * запуск продолжает окно с последнего ID, а не перечитывает с начала.
 * Позиция привязана к курсору: курсор другой — окно сначала. Ключ потерян
 * или битый — окно сначала (безопасно: запись по разнице).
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

    /** Позиция окна этого курсора; начата от другого — снять и начать окно сначала. */
    async resume(
        domain: string,
        cursor: Date,
    ): Promise<DayStoreTopUpProgress | null> {
        const saved = await this.get(domain);
        if (!saved) return null;
        if (saved.cursor === cursor.toISOString()) return saved;
        await this.clear(domain);
        return null;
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

    /** Снять позицию; false — Redis не ответил (курсор тогда не двигают). */
    async clear(domain: string): Promise<boolean> {
        return this.redisService
            .getClient()
            .del(this.key(domain))
            .then(
                () => true,
                () => false,
            );
    }

    private key(domain: string): string {
        return `${DAY_STORE_TOP_UP_PROGRESS_PREFIX}:${domain}`;
    }
}
