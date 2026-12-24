import { Logger } from '@nestjs/common';
import { portalToday } from '../../day-store/lib/day-store-clock.util';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    KPI_CLOSED_PERIOD_TTL_SECONDS,
    KPI_REPORT_CACHE_APP,
} from '../constants/report-queue.const';
import type { KpiTasksOverdueCounts } from '../use-cases/kpi-report-extras.loader';
import {
    buildKpiTasksOverdueKey,
    buildReportUsersKey,
} from './report-cache-key.util';
import { isClosedTasksOverduePeriod } from './report-cache-ttl.util';
import type { ReportResultCacheService } from './report-result-cache.service';

/** userId → число: так «Просрочено (задачи)» лежит в кэше (JSON). */
type StoredCounts = Record<string, number>;

/** Чей расчёт: портал, период, выборка, «Пересчитать», группа обзвона. */
export interface KpiTasksOverdueCacheTarget {
    domain: string;
    period: NormalizedReportPeriod;
    departament: readonly BXUserDto[];
    now: Date;
    /** «Пересчитать»: кэш не читать, число перечитать и перезаписать. */
    force: boolean;
    /** В отчёте есть колонка «Просрочено (задачи)». */
    enabled: boolean;
    /** Группа обзвона портала (не задана — не кэшируем: там нули). */
    groupId: () => number | undefined;
}

/** Чтение «Просрочено (задачи)»: числа и упёрлось ли оно в предохранитель. */
export interface KpiTasksOverdueReadResult {
    counts: KpiTasksOverdueCounts;
    /** У кого-то задачи прочитаны не все — число занижено, в кэш не кладём. */
    truncated: boolean;
}

/** Число и откуда оно: из кэша закрытых месяцев — запись (с моментом, ISO), прочитано — null. */
export interface KpiTasksOverdueLookup {
    counts: KpiTasksOverdueCounts;
    cached: { generatedAt: string } | null;
}

/**
 * «Просрочено (задачи)» закрытых месяцев — своя запись кэша, отдельно от
 * конверта отчёта: конверт из хранилища живёт буфером (числа событий
 * хранилище обновляет само), а живое чтение задач — самое долгое место
 * отчёта (на Воронеже 17 с при событиях за 1 с). Период целиком в прошлых
 * месяцах (по поясу портала) — число хранится как закрытые месяцы отчёта
 * (KPI_CLOSED_PERIOD_TTL_SECONDS), до «Пересчитать» (`force` перечитывает
 * и перезаписывает). Период текущего месяца — как раньше, без кэша. Чтение
 * с обрезкой (предохранитель страниц) не кэшируется. Сбой кэша — не сбой
 * отчёта: чтение — промах, запись — warn. Не @Injectable: создаётся
 * расчётом отчёта.
 */
export class KpiTasksOverdueCache {
    private readonly logger = new Logger(KpiTasksOverdueCache.name);

    constructor(
        private readonly cache:
            | Pick<ReportResultCacheService, 'getEnvelope' | 'setReady'>
            | undefined,
        private readonly target: KpiTasksOverdueCacheTarget,
    ) {}

    /** Число из кэша закрытых месяцев либо `read` (и запись в кэш). */
    async through(
        read: () => Promise<KpiTasksOverdueReadResult>,
    ): Promise<KpiTasksOverdueCounts> {
        return (await this.lookup(read)).counts;
    }

    /**
     * То же, что `through`, и откуда число: из кэша — момент записи
     * (сверка shadow такое число с базой на сейчас не сравнивает).
     */
    async lookup(
        read: () => Promise<KpiTasksOverdueReadResult>,
    ): Promise<KpiTasksOverdueLookup> {
        const key = this.cache ? this.key() : null;
        if (!this.cache || !key) {
            return { counts: (await read()).counts, cached: null };
        }
        const { domain, force } = this.target;
        if (!force) {
            const hit = await this.cache
                .getEnvelope<StoredCounts>(KPI_REPORT_CACHE_APP, domain, key)
                .catch(() => null);
            if (hit?.status === 'ready') {
                return {
                    counts: new Map(Object.entries(hit.data)),
                    cached: { generatedAt: hit.generatedAt },
                };
            }
        }
        return { counts: await this.readAndStore(read, key), cached: null };
    }

    private async readAndStore(
        read: () => Promise<KpiTasksOverdueReadResult>,
        key: string,
    ): Promise<KpiTasksOverdueCounts> {
        const { domain } = this.target;
        const { counts, truncated } = await read();
        if (truncated || !this.cache) return counts;
        await this.cache
            .setReady<StoredCounts>(
                KPI_REPORT_CACHE_APP,
                domain,
                key,
                Object.fromEntries(counts),
                KPI_CLOSED_PERIOD_TTL_SECONDS,
            )
            .catch((error: Error) =>
                this.logger.warn(
                    `[${domain}] «Просрочено (задачи)» не записано в кэш: ${error.message}`,
                ),
            );
        return counts;
    }

    /** Ключ закрытых месяцев; текущий месяц, без колонки или группы — null. */
    private key(): string | null {
        const { domain, period, now, enabled } = this.target;
        if (!enabled) return null;
        if (
            !isClosedTasksOverduePeriod(
                period.toIsoInclusive,
                portalToday(domain, now),
            )
        ) {
            return null;
        }
        const groupId = this.target.groupId();
        if (groupId === undefined) return null;
        return buildKpiTasksOverdueKey(
            period.fromIso,
            period.toIsoInclusive,
            buildReportUsersKey(this.target.departament.map(user => user.ID)),
            groupId,
        );
    }
}
