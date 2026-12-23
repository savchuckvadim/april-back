import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { withRedisTimeout } from '../redis/redis-timeout';

/**
 * Версия каталога конструктора — один общий токен в Redis на все порталы.
 *
 * Зачем: каталог (`konstructor/init/data`) собирается из полутора десятков
 * таблиц и весит сотни килобайт, а меняется редко — правкой в админке или
 * загрузкой книги цен. Любая запись в таблицы каталога ставит новый токен
 * (Prisma-расширение catalog-version.extension.ts). Конструктор держит
 * собранный каталог в Redis под тем токеном, при котором собрал, а фронт по
 * нему понимает, что его копия устарела.
 *
 * Токен случайный. Счётчик после потери данных Redis начался бы заново и
 * повторил прежние номера: старая копия на фронте сошла бы за свежую.
 *
 * Redis необязателен. Клиент регистрирует RedisService при создании:
 * Prisma-расширению DI недоступен. Нет клиента — подъём молча пропускается;
 * Redis недоступен — подъём повторяется по таймеру, чтение отдаёт null.
 */

/** Ключ версии: один на все порталы и все приложения. */
export const CATALOG_VERSION_KEY = 'konstructor:catalog:version';

/**
 * Срок жизни ключа, секунд. Истёк — при чтении появится новый токен, то есть
 * лишняя пересборка раз в месяц; зато ключ не висит вечно, если кэш уберут.
 */
export const CATALOG_VERSION_TTL_SEC = 30 * 24 * 60 * 60;

/**
 * Повторный подъём после записи, мс. Запись внутри транзакции поднимает
 * версию до коммита: конструктор мог успеть собрать каталог без неё и
 * положить под новым токеном. Повтор после паузы делает такую копию
 * устаревшей. Каждая новая запись откладывает повтор (debounce), поэтому
 * долгий импорт закрывается одним подъёмом после последней записи.
 */
export const CATALOG_VERSION_REBUMP_MS = 4_000;

/** Сколько раз повторять подъём, если Redis не принял его (≈10 минут). */
export const CATALOG_VERSION_RETRY_LIMIT = 150;

/** Сколько ждать версию при чтении, мс: дольше — дешевле собрать каталог из базы. */
export const CATALOG_VERSION_READ_TIMEOUT_MS = 300;

/** Команды Redis, которыми пользуется версия каталога. */
export type CatalogVersionRedis = Pick<Redis, 'get' | 'set' | 'status'>;

type RedisSource = () => CatalogVersionRedis;

const logger = new Logger('CatalogVersion');
/** Предупреждение о сбое Redis — не чаще раза в минуту, иначе импорт засыплет лог. */
const WARN_INTERVAL_MS = 60_000;

let redisSource: RedisSource | null = null;
let rebumpTimer: NodeJS.Timeout | null = null;
let failedRebumps = 0;
let lastWarnAt = 0;

/**
 * Клиент Redis для подъёма версии. Регистрирует RedisService при создании.
 * null — сбросить вместе с отложенным повтором (тесты).
 */
export const registerCatalogVersionRedis = (
    source: RedisSource | null,
): void => {
    redisSource = source;
    if (!source && rebumpTimer) {
        clearTimeout(rebumpTimer);
        rebumpTimer = null;
    }
    failedRebumps = 0;
};

/**
 * Каталог изменился: новый токен сразу и ещё раз через паузу. Не ждёт Redis
 * и не бросает: запись в базу уже прошла, её результат важнее кэша.
 */
export function bumpCatalogVersion(): void {
    if (!redisSource) return;
    failedRebumps = 0;
    void writeToken();
    scheduleRebump();
}

/**
 * Текущий токен версии; ключа нет — ставит новый (SET NX: из нескольких
 * одновременных читателей побеждает один, остальные берут его токен).
 * null — Redis не подключён, не ответил вовремя или ответил ошибкой.
 */
export async function readCatalogVersion(
    redis: CatalogVersionRedis | null | undefined,
    timeoutMs: number = CATALOG_VERSION_READ_TIMEOUT_MS,
): Promise<string | null> {
    // Клиент переподключается: команда встала бы в очередь на секунды
    if (!redis || redis.status !== 'ready') return null;
    return withRedisTimeout(ensureToken(redis), timeoutMs, null);
}

async function ensureToken(redis: CatalogVersionRedis): Promise<string | null> {
    const current = await redis.get(CATALOG_VERSION_KEY);
    if (current) return current;
    const token = randomUUID();
    const created = await redis.set(
        CATALOG_VERSION_KEY,
        token,
        'EX',
        CATALOG_VERSION_TTL_SEC,
        'NX',
    );
    if (created === 'OK') return token;
    return redis.get(CATALOG_VERSION_KEY);
}

function scheduleRebump(): void {
    if (rebumpTimer) clearTimeout(rebumpTimer);
    rebumpTimer = setTimeout(() => {
        rebumpTimer = null;
        void writeToken().then(written => {
            if (written) {
                failedRebumps = 0;
                return;
            }
            // Redis не принял: без повтора копии, собранные до записи,
            // продержались бы до конца срока (6 ч)
            failedRebumps += 1;
            if (failedRebumps < CATALOG_VERSION_RETRY_LIMIT && !rebumpTimer) {
                scheduleRebump();
            }
        });
    }, CATALOG_VERSION_REBUMP_MS);
    // Таймер не держит процесс: завершение приложения его не ждёт
    rebumpTimer.unref();
}

/** true — токен записан (или писать некуда), false — Redis не принял. */
async function writeToken(): Promise<boolean> {
    const source = redisSource;
    if (!source) return true;
    try {
        await source().set(
            CATALOG_VERSION_KEY,
            randomUUID(),
            'EX',
            CATALOG_VERSION_TTL_SEC,
        );
        return true;
    } catch (error) {
        warnThrottled(error);
        return false;
    }
}

function warnThrottled(error: unknown): void {
    const now = Date.now();
    if (now - lastWarnAt < WARN_INTERVAL_MS) return;
    lastWarnAt = now;
    const text = error instanceof Error ? error.message : String(error);
    logger.warn(`Версия каталога не поднята, повтор по таймеру: ${text}`);
}
