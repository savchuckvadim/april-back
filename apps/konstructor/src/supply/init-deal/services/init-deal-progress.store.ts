import { Injectable, Logger } from '@nestjs/common';
import { AppCacheRef, AppCacheService } from '@lib/app-cache';
import type { InitDealProgress } from '../lib/init-deal-progress';
import type { InitDealRescueMarker } from '../lib/init-deal-rescue.decision';
import type { InitDealRpaRef } from '../lib/init-deal-job';

/** Пространство AppCache подстраховки сервисной сделки. */
export const INIT_DEAL_CACHE_APP = 'konstructor-init-deal';

/**
 * Журнал и метки живут месяц: повтор и подстраховка работают в пределах
 * часов, а месяц оставляет след для разбора инцидентов.
 */
export const INIT_DEAL_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;

const progressKey = (ref: InitDealRpaRef): string =>
    `progress:${ref.typeId}:${ref.itemId}`;
const rescueKey = (ref: InitDealRpaRef): string =>
    `rescue:${ref.typeId}:${ref.itemId}`;

/**
 * Журнал шагов прогона и метки попыток подстраховки по заявке (AppCache:
 * Redis + таблица app_cache, переживает перезапуск Redis).
 *
 * Ключи разные намеренно: журнал пишет джоба, метку — крон, и общий
 * объект перетирался бы, если бы они писали одновременно.
 *
 * Сбой чтения — «журнала нет» (прогон осторожнее, см. planInitDealStep),
 * сбой записи — предупреждение: сделку ради журнала не роняем.
 */
@Injectable()
export class InitDealProgressStore {
    private readonly logger = new Logger(InitDealProgressStore.name);

    constructor(private readonly appCache: AppCacheService) {}

    async loadProgress(
        domain: string,
        ref: InitDealRpaRef,
    ): Promise<InitDealProgress | null> {
        return this.read<InitDealProgress>(this.ref(domain, progressKey(ref)));
    }

    async saveProgress(
        domain: string,
        ref: InitDealRpaRef,
        progress: InitDealProgress,
    ): Promise<void> {
        await this.write(
            this.ref(domain, progressKey(ref)),
            'progress',
            progress,
        );
    }

    async loadRescueMarker(
        domain: string,
        ref: InitDealRpaRef,
    ): Promise<InitDealRescueMarker | null> {
        return this.read<InitDealRescueMarker>(
            this.ref(domain, rescueKey(ref)),
        );
    }

    async saveRescueMarker(
        domain: string,
        ref: InitDealRpaRef,
        marker: InitDealRescueMarker,
    ): Promise<void> {
        await this.write(this.ref(domain, rescueKey(ref)), 'rescue', marker);
    }

    private async read<T>(ref: AppCacheRef): Promise<T | null> {
        try {
            return await this.appCache.get<T>(ref);
        } catch (error) {
            this.logger.warn(
                `${ref.domain}: журнал ${ref.key} не прочитан — ${(error as Error).message}`,
            );
            return null;
        }
    }

    private async write(
        ref: AppCacheRef,
        group: string,
        data: unknown,
    ): Promise<void> {
        try {
            await this.appCache.set({
                ...ref,
                group,
                data,
                ttlSeconds: INIT_DEAL_CACHE_TTL_SECONDS,
            });
        } catch (error) {
            this.logger.warn(
                `${ref.domain}: журнал ${ref.key} не записан — ${(error as Error).message}`,
            );
        }
    }

    private ref(domain: string, key: string): AppCacheRef {
        return { app: INIT_DEAL_CACHE_APP, domain, key };
    }
}
