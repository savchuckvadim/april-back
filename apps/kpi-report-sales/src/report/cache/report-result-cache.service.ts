import { Injectable } from '@nestjs/common';
import { AppCacheService } from '@lib/app-cache';

/**
 * Конверт результата отчёта в кэше: ready с данными, partial с
 * промежуточными данными (часть разделов ещё считается; короткий TTL) или
 * error с причиной. error-конверт (короткий TTL) нужен поллингу — иначе
 * упавший job оставил бы клиента в вечном 'queued'. partial — НЕ итог:
 * читатель без поддержки промежуточных ответов считает его «ещё считается».
 * Данные промежуточного — `P` (по умолчанию той же формы, что итог; у
 * KPI-отчёта — строки и признаки предварительности).
 */
export type ReportResultEnvelope<T, P = T> =
    | { status: 'ready'; data: T; generatedAt: string }
    | { status: 'partial'; data: P; generatedAt: string }
    | { status: 'error'; message: string; generatedAt: string };

/**
 * Универсальный кэш конвертов отчётных результатов поверх центрального
 * AppCache (Redis + MySQL, write-through). Используется обоими тяжёлыми
 * эндпоинтами report-модуля (kpi-report/get и calling-statistic) и
 * дайджестом — пространства разводятся параметром app. Изоляция порталов —
 * domain в каждом ключе AppCache.
 *
 * @Injectable без bitrix-состояния; в share-link-снапшоте создаётся
 * вручную `new ReportResultCacheService(appCache)` (прецедент —
 * SalesFinanceCacheService).
 */
@Injectable()
export class ReportResultCacheService {
    constructor(private readonly appCache: AppCacheService) {}

    async getEnvelope<T, P = T>(
        app: string,
        domain: string,
        key: string,
    ): Promise<ReportResultEnvelope<T, P> | null> {
        return this.appCache.get<ReportResultEnvelope<T, P>>({
            app,
            domain,
            key,
        });
    }

    /**
     * Удаляет конверт (и ready, и error). Нужен «Пересчитать»: пока воркер
     * считает заново, повторный POST поллинга идёт уже без forceRefresh и
     * без удаления получил бы прежний результат из долгого кэша.
     */
    async drop(app: string, domain: string, key: string): Promise<void> {
        await this.appCache.delete({ app, domain, key });
    }

    async setReady<T>(
        app: string,
        domain: string,
        key: string,
        data: T,
        ttlSeconds: number,
    ): Promise<void> {
        await this.write(
            { app, domain, key },
            { status: 'ready', data, generatedAt: new Date().toISOString() },
            ttlSeconds,
        );
    }

    /**
     * Промежуточный конверт: данные есть, часть разделов ещё считается.
     * Итог (`setReady`) перезапишет его по тому же ключу. `generatedAt`
     * задаёт вызывающий, когда то же время уходит ещё и событием WS (у
     * KPI-отчёта): фронт узнаёт одну и ту же запись по равенству времени.
     */
    async setPartial<T>(
        app: string,
        domain: string,
        key: string,
        data: T,
        ttlSeconds: number,
        generatedAt: Date = new Date(),
    ): Promise<void> {
        await this.write(
            { app, domain, key },
            { status: 'partial', data, generatedAt: generatedAt.toISOString() },
            ttlSeconds,
        );
    }

    /**
     * Тот же кэш для обычной задачи отчёта: ready- и partial-конверты не
     * пишутся, пока `superseded()` — true (идёт «Пересчитать» по этому
     * ключу — итоговым будет его результат, обычная задача не пишет поверх
     * ни итог, ни промежуточный).
     */
    guarded(superseded: () => Promise<boolean>): ReportResultCacheService {
        return new GuardedReportResultCache(this.appCache, superseded);
    }

    async setError(
        app: string,
        domain: string,
        key: string,
        message: string,
        ttlSeconds: number,
    ): Promise<void> {
        await this.write(
            { app, domain, key },
            { status: 'error', message, generatedAt: new Date().toISOString() },
            ttlSeconds,
        );
    }

    private async write<T, P>(
        at: { app: string; domain: string; key: string },
        envelope: ReportResultEnvelope<T, P>,
        ttlSeconds: number,
    ): Promise<void> {
        await this.appCache.set({
            ...at,
            group: 'result',
            data: envelope,
            ttlSeconds,
        });
    }
}

/**
 * Кэш обычной задачи: ready и partial не пишутся, пока идёт «Пересчитать»
 * по ключу.
 */
class GuardedReportResultCache extends ReportResultCacheService {
    constructor(
        appCache: AppCacheService,
        private readonly superseded: () => Promise<boolean>,
    ) {
        super(appCache);
    }

    override async setReady<T>(
        app: string,
        domain: string,
        key: string,
        data: T,
        ttlSeconds: number,
    ): Promise<void> {
        if (await this.superseded()) return;
        await super.setReady(app, domain, key, data, ttlSeconds);
    }

    override async setPartial<T>(
        app: string,
        domain: string,
        key: string,
        data: T,
        ttlSeconds: number,
        generatedAt: Date = new Date(),
    ): Promise<void> {
        if (await this.superseded()) return;
        await super.setPartial(app, domain, key, data, ttlSeconds, generatedAt);
    }
}
