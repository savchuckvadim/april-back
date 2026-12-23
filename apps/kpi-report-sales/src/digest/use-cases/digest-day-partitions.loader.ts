import type { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    buildDigestCallsKey,
    buildDigestDayKey,
    buildDigestPlannedKey,
    buildDigestPresentationsKey,
} from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_CACHE_GROUPS,
    KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
    KPI_DIGEST_SOURCES,
    type KpiDigestSource,
} from '../constants/digest.const';
import {
    KPI_DIGEST_PRESENTATIONS_MODE,
    type KpiDigestPresentationsMode,
} from '../constants/digest-presentations-mode.const';
import type { DigestDealFields } from '../lib/digest-deal-fields.util';
import {
    runDigestDirectly,
    runDigestPart,
    type DigestExclusive,
} from '../lib/digest-exclusive.util';
import type { DigestListFields } from '../lib/digest-list-fields.util';
import {
    noDigestCheckpoint,
    type DigestCheckpoint,
} from '../lib/digest-superseded.error';
import { isBuiltBefore } from '../lib/digest-built-at.util';
import { isClosedDay, ttlForDigestDay } from '../lib/digest-period.util';
import { stopwatch } from '../lib/digest-timings.util';
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import type {
    DigestCallsPartition,
    DigestDayPartition,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import type {
    DigestPresentationsPartition,
    DigestPresentationsStats,
} from '../types/digest-presentations.type';
import type {
    DigestPartitionsTimings,
    DigestSourced,
} from '../types/digest-timings.type';
import { DigestCallsSource } from './digest-calls.source';
import { DigestPartitionsBuilder } from './digest-partitions.builder';
import { DigestPresentationsLoader } from './digest-presentations.loader';

/** Всё, что загрузчику партиций нужно от дайджеста одного портала. */
export interface DigestDayPartitionsContext {
    domain: string;
    api: BitrixBaseApi;
    fields: DigestListFields;
    dealFields: DigestDealFields;
    /** Партиции дня и справочники презентаций (пакетно). */
    cache: Pick<
        DigestPartitionCacheService,
        'get' | 'set' | 'getMany' | 'setMany'
    >;
    /** Хранилище показателей по дням; нет — звонки только из Битрикса. */
    store?: DigestDayStorePort;
    /** Замок «уже считается» частей дня; нет — сборка без замка. */
    exclusive?: DigestExclusive;
    /**
     * Проверка между этапами (обычная задача при «Пересчитать» новее —
     * бросает DigestSupersededError). Вне fail-open: не глотается.
     */
    checkpoint?: DigestCheckpoint;
    /**
     * Готовая копия (решение владельца 22.12.2026): сегодняшний день этого
     * пояса живёт в кэше до конца местного дня, а не короткий буфер. Нет —
     * как раньше.
     */
    keepTodayTz?: ETimeZone;
    logger: Logger;
}

/** Откуда взята каждая партиция дня (журнал: сколько частей из копии). */
export interface DigestPartitionSources {
    day: KpiDigestSource;
    planned: KpiDigestSource;
    calls: KpiDigestSource;
    presentations: KpiDigestSource;
}

/** Партиции дня по всему порталу и замер их этапов. */
export interface DigestDayPartitions {
    day: DigestDayPartition;
    planned: DigestPlannedPartition;
    calls: DigestCallsPartition | null;
    presentations: DigestPresentationsPartition | null;
    timings: DigestPartitionsTimings;
    sources: DigestPartitionSources;
}

/** Основа дня (часть A дайджеста): записи и план дня, звонки. */
export interface DigestDayBase {
    day: DigestDayPartition;
    planned: DigestPlannedPartition;
    calls: DigestCallsPartition | null;
    timings: Pick<DigestPartitionsTimings, 'records' | 'calls'>;
    sources: Pick<DigestPartitionSources, 'day' | 'planned' | 'calls'>;
}

/** Презентации и продажи дня (часть C): партиция, источник и замер. */
export interface DigestDayPresentations {
    /** null — выборка сделок недоступна (предупреждение уже добавлено). */
    value: DigestPresentationsPartition | null;
    source: KpiDigestSource;
    ms: number;
    /** Замер сборки; партиция из кэша (или сбой) — null. */
    stats: DigestPresentationsStats | null;
    /**
     * По требованию (`onDemand`) готовых в кэше не было — не считались
     * (value — null, раздел `deferred`); нет — посчитаны или взяты из кэша.
     */
    deferred?: boolean;
}

/** Все партиции дня из основы и презентаций. */
export function withDigestPresentations(
    base: DigestDayBase,
    presentations: DigestDayPresentations,
): DigestDayPartitions {
    return {
        day: base.day,
        planned: base.planned,
        calls: base.calls,
        presentations: presentations.value,
        sources: { ...base.sources, presentations: presentations.source },
        timings: {
            ...base.timings,
            presentationsMs: presentations.ms,
            presentationsStats: presentations.stats,
            ...(presentations.deferred ? { presentationsDeferred: true } : {}),
        },
    };
}

export interface DigestGenerateTiming {
    now: Date;
    force: boolean;
    /**
     * Фоновое обновление: части из кэша, собранные раньше этого момента (мс),
     * считаются устаревшими и пересобираются; свежие берутся как есть.
     */
    freshSince?: number;
}

type GenerateOptions = DigestGenerateTiming;

/** Партиция в кэше: ключ, группа и день (TTL закрытого/открытого дня). */
interface PartitionSpec extends GenerateOptions {
    key: string;
    group: string;
    date: IsoDate;
}

/**
 * Источник этапа из нескольких партиций: все из кэша — «кэш», иначе
 * источник первой собранной (на ней и ушло время).
 */
const stageSource = (sources: readonly KpiDigestSource[]): KpiDigestSource =>
    sources.find(source => source !== KPI_DIGEST_SOURCES.cache) ??
    KPI_DIGEST_SOURCES.cache;

/**
 * Партиции дня дайджеста (вынесено из DigestUseCase, чтобы он не рос):
 * события дня и «запланировано на начало дня» — записи «ОП KPI» из
 * Битрикса (в записях дайджеста — комментарий и NAME, текстов в хранилище
 * нет); звонки дня — хранилище или Битрикс (`DigestCallsSource`);
 * презентации и продажи дня. Каждая — из кэша либо сборка + write-through
 * (truncated — короткий TTL). Звонки и презентации — fail-open (warning и
 * null). Замер: мс и источник каждого этапа. Основа (`loadBase`) и
 * презентации (`loadPresentations`) грузятся отдельно: дайджест по частям
 * считает между ними задачи и отдаёт промежуточные ответы.
 * НЕ Injectable: инстанс api портала — в контексте.
 */
export class DigestDayPartitionsLoader {
    constructor(private readonly ctx: DigestDayPartitionsContext) {}

    /** Все партиции дня подряд: основа, затем презентации (фоновое обновление). */
    async load(
        date: IsoDate,
        options: GenerateOptions,
        warnings: string[],
    ): Promise<DigestDayPartitions> {
        const base = await this.loadBase(date, options, warnings);
        await this.checkpoint();
        return withDigestPresentations(
            base,
            await this.loadPresentations(date, options, warnings),
        );
    }

    /** Основа дня (часть A): записи и план дня, затем звонки. */
    async loadBase(
        date: IsoDate,
        options: GenerateOptions,
        warnings: string[],
    ): Promise<DigestDayBase> {
        const builder = this.builder();

        const recordsMs = stopwatch();
        const day = await this.partition(
            this.spec(
                date,
                options,
                buildDigestDayKey(date),
                KPI_DIGEST_CACHE_GROUPS.DAY,
            ),
            async () => ({
                value: await builder.buildDay(date),
                source: KPI_DIGEST_SOURCES.bitrix,
            }),
        );
        const planned = await this.partition(
            this.spec(
                date,
                options,
                buildDigestPlannedKey(date),
                KPI_DIGEST_CACHE_GROUPS.PLANNED,
            ),
            async () => ({
                value: await builder.buildPlanned(date, warnings),
                source: KPI_DIGEST_SOURCES.bitrix,
            }),
        );
        const records = {
            ms: recordsMs(),
            source: stageSource([day.source, planned.source]),
        };
        await this.checkpoint();

        const callsMs = stopwatch();
        const calls = await this.loadCalls(
            this.spec(
                date,
                options,
                buildDigestCallsKey(date),
                KPI_DIGEST_CACHE_GROUPS.CALLS,
            ),
            builder,
            warnings,
        );
        return {
            day: day.value,
            planned: planned.value,
            calls: calls.value,
            sources: {
                day: day.source,
                planned: planned.source,
                calls: calls.source,
            },
            timings: {
                records,
                calls: { ms: callsMs(), source: calls.source },
            },
        };
    }

    /**
     * Презентации и продажи дня (часть C, последняя) — fail-open:
     * недоступные сделки не должны прятать события дня (warning + null).
     * `onDemand` — только готовая из кэша, иначе не считаются (`deferred`);
     * по умолчанию (фон готовой копии, `load`) — `now`: из кэша или сборка.
     */
    async loadPresentations(
        date: IsoDate,
        options: GenerateOptions,
        warnings: string[],
        mode: KpiDigestPresentationsMode = KPI_DIGEST_PRESENTATIONS_MODE.now,
    ): Promise<DigestDayPresentations> {
        const presentationsMs = stopwatch();
        const spec = this.spec(
            date,
            options,
            buildDigestPresentationsKey(date),
            KPI_DIGEST_CACHE_GROUPS.PRESENTATIONS,
        );
        const presentations =
            mode === KPI_DIGEST_PRESENTATIONS_MODE.onDemand
                ? await this.readyPresentations(spec)
                : await this.presentations(spec, warnings);
        return { ...presentations, ms: presentationsMs() };
    }

    private spec(
        date: IsoDate,
        options: GenerateOptions,
        key: string,
        group: string,
    ): PartitionSpec {
        return { key, group, date, ...options };
    }

    /**
     * Партиция из кэша либо сборка + write-through (truncated — короткий
     * TTL). Сборка — под замком «уже считается» по ключу партиции: её
     * собирает другой расчёт — ждём его и берём из кэша; «Пересчитать» не
     * ждёт.
     */
    private async partition<T extends { truncated: boolean; builtAt: string }>(
        spec: PartitionSpec,
        build: () => Promise<DigestSourced<T>>,
    ): Promise<DigestSourced<T>> {
        const hit = await this.cached<T>(spec);
        if (hit) return hit;
        return runDigestPart(
            this.ctx.exclusive ?? runDigestDirectly,
            spec.key,
            spec.force,
            () => this.cached<T>(spec),
            async () => {
                const built = await build();
                await this.ctx.cache.set(
                    this.ctx.domain,
                    spec.key,
                    built.value,
                    built.value.truncated
                        ? KPI_DIGEST_OPEN_DAY_TTL_SECONDS
                        : ttlForDigestDay(
                              spec.date,
                              spec.now,
                              this.ctx.keepTodayTz,
                          ),
                    spec.group,
                );
                return built;
            },
        );
    }

    /** Проверка между этапами; нет — без проверки. */
    private checkpoint(): Promise<void> {
        return (this.ctx.checkpoint ?? noDigestCheckpoint)();
    }

    /** Партиция из кэша (forceRefresh — не читается). */
    private async cached<T extends { builtAt: string }>(
        spec: PartitionSpec,
    ): Promise<DigestSourced<T> | null> {
        if (spec.force) return null;
        const cached = await this.ctx.cache.get<T>(this.ctx.domain, spec.key);
        if (!cached || isBuiltBefore(cached.builtAt, spec.freshSince)) {
            return null;
        }
        return { value: cached, source: KPI_DIGEST_SOURCES.cache };
    }

    /** Звонки дня по всему порталу; недоступность телефонии — warning, не ошибка. */
    private async loadCalls(
        spec: PartitionSpec,
        builder: DigestPartitionsBuilder,
        warnings: string[],
    ): Promise<DigestSourced<DigestCallsPartition | null>> {
        const source = new DigestCallsSource(
            this.ctx.domain,
            this.ctx.store,
            date => builder.buildCalls(date),
            this.ctx.logger,
        );
        try {
            return await this.partition(spec, () =>
                source.build(spec.date, spec),
            );
        } catch (error) {
            const message = this.fail('звонки', spec.date, error);
            warnings.push(
                `Фактические звонки за ${spec.date} недоступны: ${message}`,
            );
            return { value: null, source: KPI_DIGEST_SOURCES.bitrix };
        }
    }

    /** Партиция презентаций (сделки) из кэша или сборка; сбой — null. */
    private async presentations(
        spec: PartitionSpec,
        warnings: string[],
    ): Promise<Omit<DigestDayPresentations, 'ms'>> {
        const built: { stats: DigestPresentationsStats | null } = {
            stats: null,
        };
        try {
            const { value, source } = await this.partition(spec, async () => {
                const loader = new DigestPresentationsLoader(
                    this.ctx.api,
                    this.ctx.dealFields,
                    {
                        refs: {
                            domain: this.ctx.domain,
                            store: this.ctx.cache,
                        },
                        force: spec.force,
                        closedDay: isClosedDay(spec.date, spec.now),
                    },
                );
                const partition = await loader.load(spec.date);
                built.stats = loader.stats;
                return { value: partition, source: KPI_DIGEST_SOURCES.bitrix };
            });
            return { value, source, stats: built.stats };
        } catch (error) {
            const message = this.fail('презентации', spec.date, error);
            warnings.push(
                `Презентации и продажи за ${spec.date} недоступны: ${message}`,
            );
            return {
                value: null,
                source: KPI_DIGEST_SOURCES.bitrix,
                stats: null,
            };
        }
    }

    /**
     * По требованию: готовая партиция из кэша (тот же порог свежести, что у
     * сборки) как есть; нет её или кэш недоступен — не считаем, `deferred`.
     */
    private async readyPresentations(
        spec: PartitionSpec,
    ): Promise<Omit<DigestDayPresentations, 'ms'>> {
        try {
            const hit = await this.cached<DigestPresentationsPartition>(spec);
            if (hit) return { ...hit, stats: null };
        } catch (error) {
            this.fail('готовые презентации', spec.date, error);
        }
        // Битрикс и хранилище не читались.
        return {
            value: null,
            source: KPI_DIGEST_SOURCES.cache,
            stats: null,
            deferred: true,
        };
    }

    /** Сбой fail-open партиции: warn в журнал, текст — для предупреждения. */
    private fail(what: string, date: IsoDate, error: unknown): string {
        const message = error instanceof Error ? error.message : String(error);
        this.ctx.logger.warn(
            `[${this.ctx.domain}] ${what} за ${date} недоступны: ${message}`,
        );
        return message;
    }

    private builder(): DigestPartitionsBuilder {
        return new DigestPartitionsBuilder(
            this.ctx.api,
            this.ctx.fields,
            this.ctx.domain,
            this.ctx.logger,
        );
    }
}
