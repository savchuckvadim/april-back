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
 * (Prisma-расширение catalog-version.extension.ts), и конструктор понимает,
 * что его кэш каталога устарел. Фронту токен не виден: он сравнивает
 * отпечаток содержимого каталога (init-catalog-version.ts конструктора).
 *
 * Токен случайный. Счётчик после потери данных Redis начался бы заново и
 * повторил прежние номера: старая запись кэша сошла бы за свежую.
 *
 * Redis необязателен. Клиент регистрирует RedisService при создании и
 * снимает при закрытии: Prisma-расширению DI недоступен. Нет клиента —
 * подъём молча пропускается; Redis недоступен — подъём повторяется по
 * таймеру, чтение отдаёт null; Redis только для чтения (реплика зеркала) —
 * запись в него приостанавливается на 10 минут, а отброшенный на паузе
 * подъём делается один раз по её окончании.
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

/**
 * Немедленный подъём — не чаще раза в столько мс: импорт книги цен пишет
 * тысячи строк подряд, и без этого слал бы столько же SET. Пропущенные
 * подъёмы закрывает повторный через паузу.
 */
export const CATALOG_VERSION_BUMP_MIN_INTERVAL_MS = 100;

/** Сколько ждать версию при чтении, мс: дольше — дешевле собрать каталог из базы. */
export const CATALOG_VERSION_READ_TIMEOUT_MS = 300;

/**
 * Пауза записи в Redis после ответа READONLY, мс. Так отвечает реплика
 * (зеркало, Redis в момент смены главного узла): писать в неё бесполезно,
 * а без паузы каждый подъём и каждая пересборка каталога шли бы в Redis.
 * Подъём, отброшенный на паузе, не теряется: по её окончании идёт один.
 */
export const CATALOG_REDIS_READONLY_PAUSE_MS = 10 * 60 * 1000;

/**
 * Сколько раз повторять подъём, если Redis не принял его. Запас строго
 * больше паузы записи (≈10 мин 4 с): Redis, недоступный дольше паузы,
 * всё равно получит подъём, как только вернётся в эти пределы.
 */
export const CATALOG_VERSION_RETRY_LIMIT =
    Math.ceil(CATALOG_REDIS_READONLY_PAUSE_MS / CATALOG_VERSION_REBUMP_MS) + 1;

/** Команды Redis, которыми пользуется версия каталога. */
export type CatalogVersionRedis = Pick<Redis, 'get' | 'set' | 'status'>;

export type CatalogVersionRedisSource = () => CatalogVersionRedis;

const logger = new Logger('CatalogVersion');
/** Предупреждение о сбое Redis — не чаще раза в минуту, иначе импорт засыплет лог. */
const WARN_INTERVAL_MS = 60_000;

let redisSource: CatalogVersionRedisSource | null = null;
let rebumpTimer: NodeJS.Timeout | null = null;
let failedRebumps = 0;
let lastWarnAt = 0;
let lastBumpAt = Number.NEGATIVE_INFINITY;
let writesPausedUntil = 0;
let pauseEndTimer: NodeJS.Timeout | null = null;
/** Подъём пришёлся на паузу записи: по её окончании нужен один */
let droppedDuringPause = false;
/** Предупреждение про READONLY уже было: постоянное зеркало пишет его один раз */
let readonlyWarned = false;

/**
 * Клиент Redis для подъёма версии. Регистрирует RedisService при создании.
 * null — снять клиент вместе с отложенным повтором: после закрытия
 * приложения повторы в Redis не стучатся. Состояние (пауза записи,
 * троттлинг, счётчик повторов) сбрасывается.
 */
export const registerCatalogVersionRedis = (
    source: CatalogVersionRedisSource | null,
): void => {
    redisSource = source;
    if (rebumpTimer) {
        clearTimeout(rebumpTimer);
        rebumpTimer = null;
    }
    if (pauseEndTimer) {
        clearTimeout(pauseEndTimer);
        pauseEndTimer = null;
    }
    failedRebumps = 0;
    lastWarnAt = 0;
    lastBumpAt = Number.NEGATIVE_INFINITY;
    writesPausedUntil = 0;
    droppedDuringPause = false;
    readonlyWarned = false;
};

/**
 * Снять клиент, если зарегистрирован именно он (RedisService.onModuleDestroy):
 * закрытие одного экземпляра не снимает чужой.
 */
export const unregisterCatalogVersionRedis = (
    source: CatalogVersionRedisSource,
): void => {
    if (redisSource === source) registerCatalogVersionRedis(null);
};

/** Запись в Redis приостановлена: он ответил READONLY меньше 10 минут назад. */
export const catalogRedisWritesPaused = (now: number = Date.now()): boolean =>
    now < writesPausedUntil;

/**
 * Разбор ошибки записи в Redis — для версии и для кэша каталога. READONLY —
 * пауза записи; предупреждение об этом одно за жизнь клиента (постоянное
 * зеркало дальше пишет в debug). Остальное — предупреждение не чаще раза в
 * минуту.
 */
export function noteCatalogRedisWriteError(error: unknown): void {
    const text = errorText(error);
    if (isReadonlyError(text)) {
        const message = `Redis только для чтения (реплика): запись версии и кэша каталога приостановлена на ${CATALOG_REDIS_READONLY_PAUSE_MS / 60_000} мин`;
        if (readonlyWarned) {
            logger.debug(message);
        } else {
            readonlyWarned = true;
            logger.warn(message);
        }
        pauseWrites();
        return;
    }
    const now = Date.now();
    if (now - lastWarnAt < WARN_INTERVAL_MS) return;
    lastWarnAt = now;
    logger.warn(`Запись каталога в Redis не прошла: ${text}`);
}

/**
 * Каталог изменился: новый токен сразу (не чаще раза в 100 мс) и ещё раз
 * через паузу. Не ждёт Redis и не бросает: запись в базу уже прошла, её
 * результат важнее кэша.
 */
export function bumpCatalogVersion(): void {
    if (!redisSource) return;
    failedRebumps = 0;
    const now = Date.now();
    if (now - lastBumpAt >= CATALOG_VERSION_BUMP_MIN_INTERVAL_MS) {
        lastBumpAt = now;
        void writeToken();
    }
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
    if (catalogRedisWritesPaused()) return null;
    const token = randomUUID();
    try {
        const created = await redis.set(
            CATALOG_VERSION_KEY,
            token,
            'EX',
            CATALOG_VERSION_TTL_SEC,
            'NX',
        );
        if (created === 'OK') return token;
    } catch (error) {
        noteCatalogRedisWriteError(error);
        return null;
    }
    return redis.get(CATALOG_VERSION_KEY);
}

/**
 * Пауза записи с этого момента. По её окончании — один подъём, если на паузу
 * пришёлся хоть один: каталог мог меняться, пока Redis не принимал запись.
 */
function pauseWrites(): void {
    writesPausedUntil = Date.now() + CATALOG_REDIS_READONLY_PAUSE_MS;
    if (pauseEndTimer) clearTimeout(pauseEndTimer);
    pauseEndTimer = setTimeout(() => {
        pauseEndTimer = null;
        if (!droppedDuringPause) return;
        droppedDuringPause = false;
        void writeToken().then(written => {
            // не READONLY (Redis недоступен) — дальше обычные повторы
            if (!written && !catalogRedisWritesPaused()) {
                failedRebumps = 0;
                scheduleRebump();
            }
        });
    }, CATALOG_REDIS_READONLY_PAUSE_MS);
    pauseEndTimer.unref();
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
            // На паузе повторы не нужны: подъём отмечен отброшенным, его
            // сделает конец паузы (pauseWrites)
            if (catalogRedisWritesPaused()) return;
            // Redis не принял: без повтора записи кэша, собранные до правки,
            // продержались бы до конца срока
            failedRebumps += 1;
            if (
                redisSource &&
                failedRebumps < CATALOG_VERSION_RETRY_LIMIT &&
                !rebumpTimer
            ) {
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
    if (catalogRedisWritesPaused()) {
        droppedDuringPause = true;
        return false;
    }
    try {
        await source().set(
            CATALOG_VERSION_KEY,
            randomUUID(),
            'EX',
            CATALOG_VERSION_TTL_SEC,
        );
        return true;
    } catch (error) {
        noteCatalogRedisWriteError(error);
        // подъём не записан из-за паузы — сделать его по окончании паузы
        if (catalogRedisWritesPaused()) droppedDuringPause = true;
        return false;
    }
}

const isReadonlyError = (text: string): boolean => text.includes('READONLY');

const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
