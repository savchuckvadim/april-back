import { randomUUID } from 'crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    PORTAL_BACKGROUND_LANE_MAX_HOLD_MS,
    PORTAL_BACKGROUND_LANE_PREFIX,
    PORTAL_BACKGROUND_LANE_RENEW_MS,
    PORTAL_BACKGROUND_LANE_TTL_MS,
    PORTAL_BACKGROUND_LANE_WAITER_PREFIX,
    PORTAL_BACKGROUND_LANE_WAITER_TTL_MS,
} from '../constants/portal-background-lane.const';

/** Итог попытки: полоса была занята (`ran: false`) или работа выполнена. */
export type PortalLaneResult<T> = { ran: true; value: T } | { ran: false };

/** Атомарное снятие: удалить ключ, только если в нём наш токен. */
export const PORTAL_LANE_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Атомарное продление: только своей полосы. */
export const PORTAL_LANE_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/** Ответ SET NX при взятой полосе. */
const REDIS_OK = 'OK';

/**
 * Очерёдность сторон. Сторона, которой полоса была занята, оставляет метку
 * «ждёт» (`queueIfBusy`); уступающая сторона (`yieldToQueue`) при метке не
 * берёт полосу, так что ждавшая получает её на ближайшем тике. Взяв полосу,
 * ждавшая метку снимает.
 */
export interface PortalLaneOptions {
    queueIfBusy?: boolean;
    yieldToQueue?: boolean;
}

/** Ключ метки «ждёт очереди». */
export const portalBackgroundLaneWaiterKey = (domain: string): string =>
    `${PORTAL_BACKGROUND_LANE_WAITER_PREFIX}:${domain}`;

/** Ключ полосы портала. */
export const portalBackgroundLaneKey = (domain: string): string =>
    `${PORTAL_BACKGROUND_LANE_PREFIX}:${domain}`;

/**
 * Кластерная полоса фоновой работы по порталу: SET NX PX с токеном, попытка
 * без ожидания (занято — работа не выполняется, вызывающий пропускает портал
 * до следующего тика), продление, пока работа идёт, снятие в finally только
 * своим токеном (Lua). Остановка процесса снимает свои живые полосы.
 * @Injectable без bitrix-состояния: только ключи Redis.
 */
@Injectable()
export class PortalBackgroundLaneService implements OnModuleDestroy {
    private readonly logger = new Logger(PortalBackgroundLaneService.name);
    /** Живые свои полосы процесса: ключ → токен. */
    private readonly active = new Map<string, string>();

    constructor(private readonly redisService: RedisService) {}

    /**
     * Выполнить `work` под полосой портала; полоса занята — `{ ran: false }`
     * без вызова `work`. Полоса снимается и при ошибке `work` (она летит
     * дальше). Сбой самого Redis — исключение (полосу не взяли — не работаем).
     */
    async tryRun<T>(
        domain: string,
        work: () => Promise<T>,
        options: PortalLaneOptions = {},
    ): Promise<PortalLaneResult<T>> {
        const key = portalBackgroundLaneKey(domain);
        const waiterKey = portalBackgroundLaneWaiterKey(domain);
        const client = this.redisService.getClient();
        if (options.yieldToQueue && (await client.exists(waiterKey))) {
            return { ran: false };
        }
        const token = randomUUID();
        const reply = await client.set(
            key,
            token,
            'PX',
            PORTAL_BACKGROUND_LANE_TTL_MS,
            'NX',
        );
        if (reply !== REDIS_OK) {
            if (options.queueIfBusy) {
                await client.set(
                    waiterKey,
                    token,
                    'PX',
                    PORTAL_BACKGROUND_LANE_WAITER_TTL_MS,
                );
            }
            return { ran: false };
        }
        // Всё после взятия полосы — под try/finally: на любом пути снимаем её своим токеном.
        this.active.set(key, token);
        let timer: ReturnType<typeof setInterval> | undefined;
        try {
            if (options.queueIfBusy) await this.clearWaiter(waiterKey);
            timer = this.renew(key, token);
            return { ran: true, value: await work() };
        } finally {
            if (timer) clearInterval(timer);
            await this.release(key, token);
        }
    }

    /** Снять метку ожидания; сбой Redis — предупреждение (метка истечёт сама), работа продолжается. */
    private async clearWaiter(waiterKey: string): Promise<void> {
        try {
            await this.redisService.getClient().del(waiterKey);
        } catch (error) {
            this.logger.warn(
                `метка ожидания ${waiterKey} не снята (истечёт сама): ${(error as Error).message}`,
            );
        }
    }

    /** Остановка процесса: снять свои живые полосы, чтобы соседи не ждали TTL. */
    async onModuleDestroy(): Promise<void> {
        for (const [key, token] of [...this.active]) {
            await this.release(key, token);
        }
    }

    private async release(key: string, token: string): Promise<void> {
        this.active.delete(key);
        try {
            await this.redisService
                .getClient()
                .eval(PORTAL_LANE_RELEASE_SCRIPT, 1, key, token);
        } catch (error) {
            this.logger.warn(
                `полоса ${key} не снята (истечёт сама): ${(error as Error).message}`,
            );
        }
    }

    private renew(key: string, token: string): ReturnType<typeof setInterval> {
        const startedAt = Date.now();
        const timer = setInterval(() => {
            if (Date.now() - startedAt >= PORTAL_BACKGROUND_LANE_MAX_HOLD_MS) {
                clearInterval(timer);
                this.logger.warn(
                    `полоса ${key} держится дольше предельного срока — продление прекращено, полоса истечёт сама`,
                );
                return;
            }
            this.redisService
                .getClient()
                .eval(
                    PORTAL_LANE_RENEW_SCRIPT,
                    1,
                    key,
                    token,
                    String(PORTAL_BACKGROUND_LANE_TTL_MS),
                )
                .then(renewed => {
                    if (Number(renewed) !== 0) return;
                    clearInterval(timer);
                    this.logger.warn(
                        `полоса ${key} уже не наша (продление вернуло 0) — возможна параллельная работа`,
                    );
                })
                .catch((error: Error) =>
                    this.logger.warn(
                        `полоса ${key} не продлена: ${error.message}`,
                    ),
                );
        }, PORTAL_BACKGROUND_LANE_RENEW_MS);
        timer.unref?.();
        return timer;
    }
}
