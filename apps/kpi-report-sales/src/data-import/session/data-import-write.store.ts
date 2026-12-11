import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DATA_IMPORT_REDIS_PREFIX,
    DATA_IMPORT_REDIS_SECTIONS,
    DATA_IMPORT_SESSION_TTL_SECONDS,
    DataImportRedisSection,
} from '../constants/data-import.const';
import {
    DataImportRollbackSummary,
    DataImportWriteProgress,
    DataImportWriteSummary,
    DataImportWrittenCompany,
} from '../write/data-import-write.types';
import { DataImportSessionStore } from './data-import-session.store';

/**
 * Состояние записи и отката в Redis: записанные компании (hash — «set по
 * ключу компании» с тем, что создано), пачка в полёте, ход и итог, индекс
 * загрузок портала. TTL — как у сессии (7 дней), продлевается каждой
 * записью: пока загрузка пишется или откатывается, она не истечёт.
 * Без bitrix-состояния — обычный @Injectable.
 */
@Injectable()
export class DataImportWriteStore {
    constructor(
        private readonly redisService: RedisService,
        private readonly sessions: DataImportSessionStore,
    ) {}

    private get redis() {
        return this.redisService.getClient();
    }

    private key(
        domain: string,
        section: DataImportRedisSection,
        importId: string,
    ): string {
        return this.sessions.key(domain, section, importId);
    }

    /** Индекс загрузок портала: sorted set по времени загрузки. */
    private indexKey(domain: string): string {
        return `${DATA_IMPORT_REDIS_PREFIX}:${domain.toLowerCase()}:index`;
    }

    async getWritten(
        domain: string,
        importId: string,
    ): Promise<Map<string, DataImportWrittenCompany>> {
        const raw = await this.redis.hgetall(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.written, importId),
        );
        return new Map(
            Object.entries(raw ?? {}).map(([groupKey, value]) => [
                groupKey,
                JSON.parse(value) as DataImportWrittenCompany,
            ]),
        );
    }

    async markWritten(
        domain: string,
        importId: string,
        entries: ReadonlyMap<string, DataImportWrittenCompany>,
    ): Promise<void> {
        if (!entries.size) return;
        const key = this.key(
            domain,
            DATA_IMPORT_REDIS_SECTIONS.written,
            importId,
        );
        const flat: string[] = [];
        for (const [groupKey, value] of entries) {
            flat.push(groupKey, JSON.stringify(value));
        }
        await this.redis.hset(key, ...flat);
        await this.redis.expire(key, DATA_IMPORT_SESSION_TTL_SECONDS);
    }

    async clearWritten(domain: string, importId: string): Promise<void> {
        await this.redis.del(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.written, importId),
        );
    }

    /** Ключи компаний пачки в полёте; null — пачки нет. */
    async setInflight(
        domain: string,
        importId: string,
        groupKeys: readonly string[] | null,
    ): Promise<void> {
        const key = this.key(
            domain,
            DATA_IMPORT_REDIS_SECTIONS.inflight,
            importId,
        );
        if (!groupKeys?.length) {
            await this.redis.del(key);
            return;
        }
        await this.setJson(key, groupKeys);
    }

    async getInflight(domain: string, importId: string): Promise<string[]> {
        return (
            (await this.getJson<string[]>(
                this.key(domain, DATA_IMPORT_REDIS_SECTIONS.inflight, importId),
            )) ?? []
        );
    }

    async saveProgress(
        domain: string,
        importId: string,
        progress: DataImportWriteProgress | null,
    ): Promise<void> {
        const key = this.key(
            domain,
            DATA_IMPORT_REDIS_SECTIONS.writeProgress,
            importId,
        );
        if (!progress) await this.redis.del(key);
        else await this.setJson(key, progress);
    }

    async getProgress(
        domain: string,
        importId: string,
    ): Promise<DataImportWriteProgress | null> {
        return this.getJson(
            this.key(
                domain,
                DATA_IMPORT_REDIS_SECTIONS.writeProgress,
                importId,
            ),
        );
    }

    async saveSummary(
        domain: string,
        importId: string,
        summary: DataImportWriteSummary,
    ): Promise<void> {
        await this.setJson(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.writeSummary, importId),
            summary,
        );
    }

    async getSummary(
        domain: string,
        importId: string,
    ): Promise<DataImportWriteSummary | null> {
        return this.getJson(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.writeSummary, importId),
        );
    }

    async saveRollbackSummary(
        domain: string,
        importId: string,
        summary: DataImportRollbackSummary,
    ): Promise<void> {
        await this.setJson(
            this.key(
                domain,
                DATA_IMPORT_REDIS_SECTIONS.rollbackSummary,
                importId,
            ),
            summary,
        );
    }

    async getRollbackSummary(
        domain: string,
        importId: string,
    ): Promise<DataImportRollbackSummary | null> {
        return this.getJson(
            this.key(
                domain,
                DATA_IMPORT_REDIS_SECTIONS.rollbackSummary,
                importId,
            ),
        );
    }

    /**
     * Продлить жизнь загрузки: сессия, разбор, итог дублей и записи живут
     * ещё 7 дней (пишем или откатываем — данные нужны).
     */
    async touch(domain: string, importId: string): Promise<void> {
        const sections = Object.values(DATA_IMPORT_REDIS_SECTIONS).filter(
            section => section !== DATA_IMPORT_REDIS_SECTIONS.fingerprint,
        );
        await Promise.all(
            sections.map(section =>
                this.redis.expire(
                    this.key(domain, section, importId),
                    DATA_IMPORT_SESSION_TTL_SECONDS,
                ),
            ),
        );
    }

    /** Загрузка в индекс портала (повтор безвреден). */
    async addToIndex(
        domain: string,
        importId: string,
        createdAt: string,
    ): Promise<void> {
        const key = this.indexKey(domain);
        await this.redis.zadd(
            key,
            Date.parse(createdAt) || Date.now(),
            importId,
        );
        await this.redis.expire(key, DATA_IMPORT_SESSION_TTL_SECONDS);
    }

    /** Номера загрузок портала, новые первыми. */
    async listIndex(domain: string, limit: number): Promise<string[]> {
        return this.redis.zrevrange(this.indexKey(domain), 0, limit - 1);
    }

    async removeFromIndex(
        domain: string,
        importIds: readonly string[],
    ): Promise<void> {
        if (importIds.length) {
            await this.redis.zrem(this.indexKey(domain), ...importIds);
        }
    }

    private async getJson<T>(key: string): Promise<T | null> {
        const raw = await this.redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
    }

    private async setJson(key: string, value: object): Promise<void> {
        await this.redis.set(
            key,
            JSON.stringify(value),
            'EX',
            DATA_IMPORT_SESSION_TTL_SECONDS,
        );
    }
}
