import { Injectable } from '@nestjs/common';
import { gunzipSync, gzipSync } from 'zlib';
import { RedisService } from '@/core/redis/redis.service';
import {
    DATA_IMPORT_REDIS_PREFIX,
    DATA_IMPORT_REDIS_SECTIONS,
    DATA_IMPORT_SESSION_TTL_SECONDS,
    DataImportRedisSection,
} from '../constants/data-import.const';
import {
    DataImportProgress,
    DataImportSession,
    DataImportStoredAnalysis,
    DataImportStoredPreview,
    ImportDuplicatesReport,
} from './data-import-session.types';

/**
 * Хранилище загрузок в Redis (своей таблицы нет — решение владельца; на
 * проде Redis с appendonly). Ключи по домену и importId, TTL 7 дней.
 *
 * Разные писатели — разные ключи: сессию правят ручки и воркер на смене
 * статуса, прогресс — только воркер, флаг отмены — только ручка. Так
 * частые отметки прогресса не затирают отмену и наоборот. Большие части
 * (разбор файла, список совпадений) хранятся сжатыми.
 *
 * Без bitrix-состояния — обычный @Injectable.
 */
@Injectable()
export class DataImportSessionStore {
    constructor(private readonly redisService: RedisService) {}

    private get redis() {
        return this.redisService.getClient();
    }

    key(domain: string, section: DataImportRedisSection, id: string): string {
        return `${DATA_IMPORT_REDIS_PREFIX}:${domain.toLowerCase()}:${section}:${id}`;
    }

    async getSession(
        domain: string,
        importId: string,
    ): Promise<DataImportSession | null> {
        return this.getJson<DataImportSession>(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.session, importId),
        );
    }

    async saveSession(session: DataImportSession): Promise<void> {
        await this.setJson(
            this.key(
                session.domain,
                DATA_IMPORT_REDIS_SECTIONS.session,
                session.importId,
            ),
            session,
        );
    }

    /** Точечная правка сессии (статус, итог); нет сессии — null. */
    async patchSession(
        domain: string,
        importId: string,
        patch: Partial<Omit<DataImportSession, 'importId' | 'domain'>>,
    ): Promise<DataImportSession | null> {
        const current = await this.getSession(domain, importId);
        if (!current) return null;
        const next: DataImportSession = {
            ...current,
            ...patch,
            updatedAt: new Date().toISOString(),
        };
        await this.saveSession(next);
        return next;
    }

    async saveAnalysis(
        domain: string,
        importId: string,
        analysis: DataImportStoredAnalysis,
    ): Promise<void> {
        await this.setPacked(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.analysis, importId),
            analysis,
        );
    }

    async getAnalysis(
        domain: string,
        importId: string,
    ): Promise<DataImportStoredAnalysis | null> {
        return this.getPacked<DataImportStoredAnalysis>(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.analysis, importId),
        );
    }

    async savePreview(
        domain: string,
        importId: string,
        preview: DataImportStoredPreview,
    ): Promise<void> {
        await this.setPacked(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.preview, importId),
            preview,
        );
    }

    async getPreview(
        domain: string,
        importId: string,
    ): Promise<DataImportStoredPreview | null> {
        return this.getPacked<DataImportStoredPreview>(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.preview, importId),
        );
    }

    async saveDuplicates(
        domain: string,
        importId: string,
        report: ImportDuplicatesReport,
    ): Promise<void> {
        await this.setPacked(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.duplicates, importId),
            report,
        );
    }

    async getDuplicates(
        domain: string,
        importId: string,
    ): Promise<ImportDuplicatesReport | null> {
        return this.getPacked<ImportDuplicatesReport>(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.duplicates, importId),
        );
    }

    async saveProgress(
        domain: string,
        importId: string,
        progress: DataImportProgress | null,
    ): Promise<void> {
        const key = this.key(
            domain,
            DATA_IMPORT_REDIS_SECTIONS.progress,
            importId,
        );
        if (!progress) {
            await this.redis.del(key);
            return;
        }
        await this.setJson(key, progress);
    }

    async getProgress(
        domain: string,
        importId: string,
    ): Promise<DataImportProgress | null> {
        return this.getJson<DataImportProgress>(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.progress, importId),
        );
    }

    /** Флаг «остановить»: ставит ручка, читает воркер перед каждой пачкой. */
    async setCancelRequested(
        domain: string,
        importId: string,
        requested: boolean,
    ): Promise<void> {
        const key = this.key(
            domain,
            DATA_IMPORT_REDIS_SECTIONS.cancel,
            importId,
        );
        if (!requested) {
            await this.redis.del(key);
            return;
        }
        await this.redis.set(key, '1', 'EX', DATA_IMPORT_SESSION_TTL_SECONDS);
    }

    async isCancelRequested(
        domain: string,
        importId: string,
    ): Promise<boolean> {
        const value = await this.redis.get(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.cancel, importId),
        );
        return value === '1';
    }

    /** importId прошлой загрузки того же файла на портале. */
    async findByFingerprint(
        domain: string,
        sha256: string,
    ): Promise<string | null> {
        return this.redis.get(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.fingerprint, sha256),
        );
    }

    async rememberFingerprint(
        domain: string,
        sha256: string,
        importId: string,
    ): Promise<void> {
        await this.redis.set(
            this.key(domain, DATA_IMPORT_REDIS_SECTIONS.fingerprint, sha256),
            importId,
            'EX',
            DATA_IMPORT_SESSION_TTL_SECONDS,
        );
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

    private async getPacked<T>(key: string): Promise<T | null> {
        const raw = await this.redis.getBuffer(key);
        return raw ? (JSON.parse(gunzipSync(raw).toString('utf8')) as T) : null;
    }

    private async setPacked(key: string, value: object): Promise<void> {
        await this.redis.set(
            key,
            gzipSync(Buffer.from(JSON.stringify(value), 'utf8')),
            'EX',
            DATA_IMPORT_SESSION_TTL_SECONDS,
        );
    }
}
