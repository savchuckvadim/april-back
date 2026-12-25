import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { holdRedisLock, startRenewal } from '@lib/core/redis/redis-lock';

/**
 * Сериализация и шардирование параллельных джобов.
 *
 * Задача: поднять concurrency воркеров, не поймав две беды сразу.
 *  1. ГОНКА ПО КЛИЕНТУ. Два отчёта по одному клиенту одновременно ищут
 *     «текущую основную сделку» — и оба могут её создать (дубль), а
 *     batch-записи полей перемешаются. Лечится локом на ключ клиента:
 *     разные клиенты идут параллельно, один клиент — строго по очереди.
 *  2. ЖИРНЫЙ ПОРТАЛ. Один домен с очередью из сотни отчётов иначе выест
 *     весь concurrency, и остальные порталы будут ждать его. Лечится
 *     счётчиком одновременных джобов НА ДОМЕН.
 *
 * Оба примитива — в Redis: воркеров может быть несколько реплик, память
 * процесса тут не поможет. Redis недоступен — работаем как раньше
 * (последовательно и без шардирования), а не падаем: очередь важнее
 * оптимизации.
 */

/**
 * Клиентский лок: столько он живёт после падения процесса. Живой джоб лок
 * продлевает (redis-lock.ts), поэтому пауза ядра Битрикса на лимите метода
 * (до 10 минут) его не роняет.
 */
const ENTITY_LOCK_TTL_SEC = 600;
/** Слот домена живёт не дольше лока — иначе счётчик «протечёт» вверх. */
const DOMAIN_SLOT_TTL_SEC = ENTITY_LOCK_TTL_SEC;
/**
 * Счётчик домена продлевается редко: токена у него нет, и частое продление
 * не дало бы умереть месту, утёкшему после падения воркера. Джобы короче
 * пяти минут его не трогают.
 */
const DOMAIN_SLOT_RENEW_EVERY_MS = (DOMAIN_SLOT_TTL_SEC / 2) * 1000;

/**
 * Перехват СВОЕГО лока: значение подменяется, только если оно не изменилось
 * с момента чтения — иначе два перехвата одной операции прошли бы оба.
 */
const TAKE_OVER_IF_SAME_LUA =
    'if redis.call("get", KEYS[1]) == ARGV[1] then redis.call("set", KEYS[1], ARGV[2], "EX", ARGV[3]) return 1 else return 0 end';

/**
 * Метка запуска процесса: новая при каждом старте. По ней лок «остался от
 * процесса, которого больше нет» отличается от лока, который держит этот же
 * процесс и, возможно, ещё работает.
 */
const PROCESS_BOOT_ID = randomUUID();
/** Разделитель «владелец@запуск» в значении лока; в UUID его не бывает. */
const OWNER_SEPARATOR = '@';

type QueueRedis = ReturnType<RedisService['getClient']>;
/** Узкий вид eval: у ioredis перегрузки не выводятся под наши вызовы. */
type EvalOnKey = {
    eval(
        script: string,
        numKeys: number,
        key: string,
        ...args: string[]
    ): Promise<unknown>;
};

export interface QueueSlotHandle {
    /** Слот получен: джоб можно выполнять. */
    acquired: boolean;
    /** Почему не получен — для лога и решения «отложить». */
    reason?: 'entity-busy' | 'domain-full';
    /** Освободить всё захваченное. Идемпотентно. */
    release(): Promise<void>;
}

const NOOP_RELEASE = (): Promise<void> => Promise.resolve();

@Injectable()
export class QueueConcurrencyService {
    private readonly logger = new Logger(QueueConcurrencyService.name);

    constructor(private readonly redisService: RedisService) {}

    /**
     * Занять слот на выполнение джоба: сначала домен (дешевле отсеять),
     * потом клиента. Не удалось — вернётся `acquired: false`, и вызывающий
     * ОБЯЗАН переложить джоб с задержкой, а не выполнять его.
     */
    async acquire(input: {
        queue: string;
        domain: string;
        /** Ключ клиента: `${entityType}:${entityId}`. Пусто — только домен. */
        entityKey?: string | null;
        /** Сколько джобов домена выполнять одновременно. */
        maxPerDomain: number;
        /**
         * Кто захватывает (id операции). Задан — лок, оставшийся от ЭТОЙ ЖЕ
         * операции в процессе, которого больше нет (перезапуск посреди
         * работы), перехватывается сразу, а не ждёт своего TTL.
         */
        ownerId?: string | null;
    }): Promise<QueueSlotHandle> {
        const redis = this.safeClient();
        if (!redis) return { acquired: true, release: NOOP_RELEASE };

        const domainKey = this.domainKey(input.queue, input.domain);
        const lockKey = input.entityKey
            ? this.entityKey(input.queue, input.domain, input.entityKey)
            : null;
        // Значение — уникальный токен захвата, НЕ pid: у двух воркеров pid
        // может совпасть (реплики в контейнерах), и release одного удалял бы
        // лок другого. С владельцем — «владелец@запуск», чтобы повторная
        // доставка узнала свой лок.
        const token = input.ownerId
            ? `${input.ownerId}${OWNER_SEPARATOR}${PROCESS_BOOT_ID}`
            : randomUUID();

        try {
            /*
             * Перехват — ДО счётчика домена: место в нём уже занято оборванной
             * доставкой этой же операции, второй incr удвоил бы её, и портал
             * стоял бы с «domain-full» до истечения счётчика.
             */
            if (
                lockKey &&
                input.ownerId &&
                (await this.takeOver(redis, lockKey, input.ownerId, token))
            ) {
                return this.holdSlot(redis, domainKey, { lockKey, token });
            }

            const active = await redis.incr(domainKey);
            /*
             * TTL — только СВЕЖЕМУ ключу (находка ревью): переармирование на
             * каждом acquire означало бы, что утёкший после падения воркера
             * счётчик никогда не умрёт — retry-цикл перекладок сам продлевал
             * бы ему жизнь каждые 3 секунды. Долгую работу продлевает
             * только сам её джоб (holdSlot). Истёк счётчик всё-таки
             * посреди работы — это деградация в сторону «пропустить», а не
             * «заклинить», release ниже клампует уход в минус.
             */
            if (active === 1) {
                await redis.expire(domainKey, DOMAIN_SLOT_TTL_SEC);
            }
            if (active > input.maxPerDomain) {
                await redis.decr(domainKey).catch(() => undefined);
                return {
                    acquired: false,
                    reason: 'domain-full',
                    release: NOOP_RELEASE,
                };
            }

            if (!lockKey) return this.holdSlot(redis, domainKey, null);

            const locked = await redis.set(
                lockKey,
                token,
                'EX',
                ENTITY_LOCK_TTL_SEC,
                'NX',
            );
            if (!locked) {
                await this.releaseDomain(redis, domainKey);
                return {
                    acquired: false,
                    reason: 'entity-busy',
                    release: NOOP_RELEASE,
                };
            }

            return this.holdSlot(redis, domainKey, { lockKey, token });
        } catch (error) {
            this.logger.warn(
                `слот ${input.queue}/${input.domain} не проверен (${(error as Error).message}) — джоб выполняется без ограничений`,
            );
            return { acquired: true, release: NOOP_RELEASE };
        }
    }

    /**
     * Лок клиента остался от этой же операции, а процесса, который его
     * держал, уже нет (выкладка оборвала отчёт) — забираем его себе. Без
     * этого повторная доставка ждала чужого TTL (10 минут), а перекладки
     * кончались раньше, и отчёт падал с «очередь перегружена».
     *
     * НЕ перехватываем лок своего же запуска: Bull мог счесть джоб зависшим,
     * пока прошлая доставка ещё выполняется в этом процессе, — второй прогон
     * пошёл бы рядом с первым. С несколькими репликами тот же случай в
     * соседнем процессе неотличим от упавшего — это принятый компромисс
     * at-least-once.
     */
    private async takeOver(
        redis: QueueRedis,
        lockKey: string,
        ownerId: string,
        token: string,
    ): Promise<boolean> {
        const current = await redis.get(lockKey);
        if (!current) return false;
        const separatorAt = current.lastIndexOf(OWNER_SEPARATOR);
        if (separatorAt < 0) return false;
        if (current.slice(0, separatorAt) !== ownerId) return false;
        if (current.slice(separatorAt + 1) === PROCESS_BOOT_ID) return false;

        const taken = await (redis as unknown as EvalOnKey).eval(
            TAKE_OVER_IF_SAME_LUA,
            1,
            lockKey,
            current,
            token,
            String(ENTITY_LOCK_TTL_SEC),
        );
        if (Number(taken) !== 1) return false;
        this.logger.warn(
            `лок ${lockKey} остался от оборванной доставки той же операции — перехвачен`,
        );
        return true;
    }

    /**
     * Слот взят: лок клиента и место домена продлеваются, пока джоб жив (но
     * не дольше предела redis-lock.ts). Снятие — в порядке, обратном
     * захвату, идемпотентно; лок снимается только своим токеном.
     */
    private holdSlot(
        redis: QueueRedis,
        domainKey: string,
        lock: { lockKey: string; token: string } | null,
    ): QueueSlotHandle {
        const held = lock
            ? holdRedisLock(redis, {
                  key: lock.lockKey,
                  token: lock.token,
                  ttlMs: ENTITY_LOCK_TTL_SEC * 1000,
                  logger: this.logger,
              })
            : null;
        const stopDomainRenewal = startRenewal({
            everyMs: DOMAIN_SLOT_RENEW_EVERY_MS,
            renew: async () =>
                (await redis.expire(domainKey, DOMAIN_SLOT_TTL_SEC)) === 1,
            // Счётчик не замок: истечёт — портал возьмёт лишний джоб.
            onError: () => undefined,
            onMaxLife: () => undefined,
        });
        let released = false;
        return {
            acquired: true,
            release: async () => {
                if (released) return;
                released = true;
                stopDomainRenewal();
                await held?.release();
                await this.releaseDomain(redis, domainKey);
            },
        };
    }

    /**
     * Вернуть место домена. Кламп: счётчик мог истечь по TTL посреди работы —
     * decr из нуля увёл бы его в минус и навсегда расширил лимит.
     */
    private async releaseDomain(
        redis: QueueRedis,
        domainKey: string,
    ): Promise<void> {
        const next = await redis.decr(domainKey).catch(() => undefined);
        if (typeof next === 'number' && next < 0) {
            await redis.del(domainKey).catch(() => undefined);
        }
    }

    private domainKey(queue: string, domain: string): string {
        return `queue:${queue}:domain:${domain}:active`;
    }

    private entityKey(queue: string, domain: string, key: string): string {
        return `queue:${queue}:lock:${domain}:${key}`;
    }

    /** Redis может быть не поднят (тесты, локальный запуск) — это не ошибка. */
    private safeClient(): QueueRedis | null {
        try {
            return this.redisService.getClient() ?? null;
        } catch {
            return null;
        }
    }
}
