import { randomUUID } from 'crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    KPI_DIGEST_BUILD_LOCK_PREFIX,
    KPI_DIGEST_BUILD_LOCK_RENEW_MS,
    KPI_DIGEST_BUILD_LOCK_TTL_MS,
} from '../constants/digest-build-lock.const';

/**
 * Взятые замки частей дня одним заходом (одним токеном): снять и продлить
 * можно только своим токеном. Занятые соседом части сюда не входят.
 */
export interface DigestBuildLock {
    /** Имена взятых частей (подмножество запрошенных, в их порядке). */
    names: string[];
    /** Ключи Redis взятых частей (в том же порядке). */
    keys: string[];
    token: string;
    /** Таймер продления (нет — ни одной части не взято или тестовый замок). */
    renewTimer?: ReturnType<typeof setInterval>;
}

/** Что нужно ожиданию частей от замка (`runDigestParts`). */
export interface DigestBuildLockPort {
    /**
     * Взять свободные замки частей без ожидания (SET NX каждой); занятые
     * соседом — не взяты. Сбой Redis — исключение.
     */
    acquire(domain: string, names: readonly string[]): Promise<DigestBuildLock>;
    /** Снять свои замки; сбой не бросает (замки истекут сами). */
    release(lock: DigestBuildLock): Promise<void>;
}

/** Атомарное снятие: удалить ключ, только если в нём наш токен. */
export const DIGEST_BUILD_LOCK_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Атомарное продление: только своего замка. */
export const DIGEST_BUILD_LOCK_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/** Ответ SET NX при взятом замке. */
const REDIS_OK = 'OK';

/** Ключ замка части: префикс, домен, имя части (ключ её кэша). */
export const digestBuildLockKey = (domain: string, name: string): string =>
    `${KPI_DIGEST_BUILD_LOCK_PREFIX}:${domain}:${name}`;

/** Ответы пайплайна: [ошибка, результат] на команду; нет ответа — пусто. */
type PipelineReplies = [Error | null, unknown][] | null;

/**
 * Замки «уже считается» частей дня дайджеста в Redis: SET NX PX с токеном —
 * пачкой (одним пайплайном на заход: у задач дня часть — сотрудник, их
 * сотни), TTL минута и продление каждые 20 с, пока сборка идёт (замки
 * упавшего воркера освобождаются сами). Снятие и продление — Lua-скриптами
 * только своим токеном. Сбой пайплайна после части SET NX — снимаем всё
 * запрошенное своим токеном (встали только наши). Остановка процесса
 * (выкладка) снимает свои живые замки — соседи не ждут TTL. Ожидание
 * занятых частей — `runDigestParts`. @Injectable без bitrix-состояния: в
 * реестре — только свои замки Redis.
 */
@Injectable()
export class DigestBuildLockService
    implements DigestBuildLockPort, OnModuleDestroy
{
    private readonly logger = new Logger(DigestBuildLockService.name);
    /** Живые свои замки процесса — снимаются при остановке. */
    private readonly active = new Set<DigestBuildLock>();

    constructor(private readonly redisService: RedisService) {}

    async acquire(
        domain: string,
        names: readonly string[],
    ): Promise<DigestBuildLock> {
        const token = randomUUID();
        if (!names.length) return { names: [], keys: [], token };
        const requested = names.map(name => digestBuildLockKey(domain, name));
        const pipeline = this.redisService.getClient().pipeline();
        for (const key of requested) {
            pipeline.set(key, token, 'PX', KPI_DIGEST_BUILD_LOCK_TTL_MS, 'NX');
        }
        let replies: PipelineReplies;
        try {
            replies = await pipeline.exec();
        } catch (error) {
            // Часть SET NX могла встать до сбоя: снять своим токеном.
            await this.evalEach(DIGEST_BUILD_LOCK_RELEASE_SCRIPT, requested, [
                token,
            ]).catch(() => undefined);
            throw error;
        }
        const taken = names.filter(
            (_, index) =>
                !replies?.[index]?.[0] && replies?.[index]?.[1] === REDIS_OK,
        );
        const keys = taken.map(name => digestBuildLockKey(domain, name));
        if (!keys.length) return { names: [], keys, token };
        const lock: DigestBuildLock = {
            names: taken,
            keys,
            token,
            renewTimer: this.renew(keys, token),
        };
        this.active.add(lock);
        return lock;
    }

    async release(lock: DigestBuildLock): Promise<void> {
        this.active.delete(lock);
        if (lock.renewTimer) clearInterval(lock.renewTimer);
        if (!lock.keys.length) return;
        await this.evalEach(DIGEST_BUILD_LOCK_RELEASE_SCRIPT, lock.keys, [
            lock.token,
        ]).catch((error: Error) =>
            this.logger.warn(
                `замки ${lock.keys[0]}… (${lock.keys.length}) не сняты (истекут сами): ${error.message}`,
            ),
        );
    }

    /** Остановка процесса: снять свои живые замки (по одному заходу). */
    async onModuleDestroy(): Promise<void> {
        for (const lock of [...this.active]) await this.release(lock);
    }

    /**
     * Продлевать замки, пока они не сняты. Продление вернуло 0 — замок уже
     * не наш (истёк, взял другой воркер): warn; не наш ни один — больше не
     * продлевать.
     */
    private renew(
        keys: readonly string[],
        token: string,
    ): ReturnType<typeof setInterval> {
        const timer = setInterval(() => {
            this.evalEach(DIGEST_BUILD_LOCK_RENEW_SCRIPT, keys, [
                token,
                String(KPI_DIGEST_BUILD_LOCK_TTL_MS),
            ])
                .then(replies => {
                    const lost = keys.filter(
                        (_, index) => Number(replies?.[index]?.[1]) === 0,
                    );
                    if (!lost.length) return;
                    if (lost.length === keys.length) clearInterval(timer);
                    this.logger.warn(
                        `замки ${lost[0]}… (${lost.length}) уже не наши (продление вернуло 0) — часть может собираться дважды`,
                    );
                })
                .catch((error: Error) =>
                    this.logger.warn(
                        `замки ${keys[0]}… (${keys.length}) не продлены: ${error.message}`,
                    ),
                );
        }, KPI_DIGEST_BUILD_LOCK_RENEW_MS);
        timer.unref?.();
        return timer;
    }

    /** Скрипт на каждый ключ одним пайплайном. */
    private async evalEach(
        script: string,
        keys: readonly string[],
        args: readonly string[],
    ): Promise<PipelineReplies> {
        const pipeline = this.redisService.getClient().pipeline();
        for (const key of keys) pipeline.eval(script, 1, key, ...args);
        return pipeline.exec();
    }
}
