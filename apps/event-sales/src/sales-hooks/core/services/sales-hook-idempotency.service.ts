import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import { AppCacheService } from '@lib/app-cache';
import { acquireRedisLock, HeldRedisLock } from '@lib/core/redis/redis-lock';
import {
    SALES_HOOK_ALIAS_TTL_SECONDS,
    SALES_HOOK_CACHE_APP,
    SALES_HOOK_DEDUPE_TTL_SECONDS,
    SALES_HOOK_LOCK_TTL_MS,
    SALES_HOOK_UNFINISHED_TTL_SECONDS,
} from '../constants/sales-hook.const';
import { EnumSalesHookCode } from '../constants/sales-hook-code.enum';

/** Замки всех сущностей операции: снимаются вместе. */
export type SalesHookEntitiesLock = Pick<HeldRedisLock, 'release'>;

/** Операция, уже принявшая такой же элемент. */
export interface SalesHookSeenMark {
    operationId: string;
    /** Принят недавно: повтор, даже если та операция уже закончена. */
    recent: boolean;
}

/**
 * Идемпотентность каркаса без новых таблиц:
 *  - Redis NX-lock — взаимное исключение (кнопка × робот по одной сущности),
 *    берёт обработчик джоба (queue/sales-hook-job.handler.ts);
 *  - `seen:{fingerprint}` в app-cache — повтор робота вне окна тишины и
 *    повторный клик, пока такая же операция не закончена;
 *  - `op-alias:...` в app-cache — схлопывание двойного клика без operationId.
 *
 * Это ВСПОМОГАТЕЛЬНЫЕ слои: главный слой — доменная идемпотентность в самих
 * use-case-ах (перечитывание состояния в Битриксе перед записью).
 */
@Injectable()
export class SalesHookIdempotencyService {
    private readonly logger = new Logger(SalesHookIdempotencyService.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly appCache: AppCacheService,
    ) {}

    /**
     * Детерминированный отпечаток элемента: hook + сущность + нормализованные
     * бизнес-параметры (ключи сортируются перед сериализацией).
     */
    fingerprint(
        hook: EnumSalesHookCode,
        entityKey: string,
        params: Record<string, unknown> = {},
    ): string {
        const sorted = Object.keys(params)
            .sort()
            .map(key => `${key}=${JSON.stringify(params[key])}`)
            .join('&');
        return createHash('md5')
            .update(`${hook}|${entityKey}|${sorted}`)
            .digest('hex');
    }

    /**
     * Замки на все сущности операции: взяты все или ни одного (null — какая-то
     * занята). Пока операция идёт, замки продлеваются. Сбой Redis —
     * исключение.
     */
    async lockEntities(
        domain: string,
        hook: EnumSalesHookCode,
        entityKeys: string[],
    ): Promise<SalesHookEntitiesLock | null> {
        const redis = this.redisService.getClient();
        const held: HeldRedisLock[] = [];
        const release = async (): Promise<void> => {
            await Promise.all(held.map(lock => lock.release()));
        };
        try {
            // Порядок один для всех: пачки с общими сущностями не мешают
            // друг другу по кругу.
            for (const entityKey of [...new Set(entityKeys)].sort()) {
                const lock = await acquireRedisLock(redis, {
                    key: this.lockKey(domain, hook, entityKey),
                    ttlMs: SALES_HOOK_LOCK_TTL_MS,
                    logger: this.logger,
                });
                if (!lock) {
                    await release();
                    return null;
                }
                held.push(lock);
            }
        } catch (error) {
            await release();
            throw error;
        }
        return { release };
    }

    /**
     * Операция, уже принявшая элемент с таким отпечатком; null — не было.
     * Давняя (`recent: false`) — повтор, только если она ещё не закончена:
     * это решает приёмка по статусу.
     */
    async getSeen(
        domain: string,
        fingerprint: string,
    ): Promise<SalesHookSeenMark | null> {
        const seen = await this.appCache.get<{
            operationId: string;
            at?: number;
        }>({
            app: SALES_HOOK_CACHE_APP,
            domain,
            key: `seen:${fingerprint}`,
        });
        if (!seen) return null;
        // Без времени — метка прошлой версии: она живёт только окно повтора.
        const ageMs = Date.now() - (seen.at ?? Date.now());
        return {
            operationId: seen.operationId,
            recent: ageMs < SALES_HOOK_DEDUPE_TTL_SECONDS * 1000,
        };
    }

    /** Помечает отпечаток принятым — вызывается ПОСЛЕ успешной постановки. */
    async markSeen(
        domain: string,
        fingerprint: string,
        operationId: string,
    ): Promise<void> {
        await this.appCache.set({
            app: SALES_HOOK_CACHE_APP,
            domain,
            key: `seen:${fingerprint}`,
            group: 'dedupe',
            data: { operationId, at: Date.now() },
            ttlSeconds: SALES_HOOK_UNFINISHED_TTL_SECONDS,
        });
    }

    /**
     * Alias двойного клика: фронт не прислал operationId — по (hook, сущность,
     * пользователь) вспоминаем operationId недавней операции.
     */
    async getAliasOperationId(
        domain: string,
        hook: EnumSalesHookCode,
        entityKey: string,
        bxUserId?: number,
    ): Promise<string | null> {
        const alias = await this.appCache.get<{ operationId: string }>({
            app: SALES_HOOK_CACHE_APP,
            domain,
            key: this.aliasKey(hook, entityKey, bxUserId),
        });
        return alias?.operationId ?? null;
    }

    async setAliasOperationId(
        domain: string,
        hook: EnumSalesHookCode,
        entityKey: string,
        operationId: string,
        bxUserId?: number,
    ): Promise<void> {
        await this.appCache.set({
            app: SALES_HOOK_CACHE_APP,
            domain,
            key: this.aliasKey(hook, entityKey, bxUserId),
            group: 'dedupe',
            data: { operationId },
            ttlSeconds: SALES_HOOK_ALIAS_TTL_SECONDS,
        });
    }

    private lockKey(
        domain: string,
        hook: EnumSalesHookCode,
        entityKey: string,
    ): string {
        return `sales_hook_lock:${domain}:${hook}:${entityKey}`;
    }

    private aliasKey(
        hook: EnumSalesHookCode,
        entityKey: string,
        bxUserId?: number,
    ): string {
        return `op-alias:${hook}:${entityKey}:${bxUserId ?? 'anon'}`;
    }
}
