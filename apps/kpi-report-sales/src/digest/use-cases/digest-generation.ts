import type { Logger } from '@nestjs/common';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    buildReportUsersKey,
    type ReportResultCacheService,
} from '../../report';
import { buildDigestResultKey } from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_RESULT_TTL_SECONDS,
} from '../constants/digest.const';
import {
    KPI_DIGEST_PARTIAL_GRACE_MS,
    KPI_DIGEST_PARTIAL_TTL_SECONDS,
} from '../constants/digest-progressive.const';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import type { KpiDigestTasksMetaDto } from '../dto/digest-tasks.dto';
import { digestCopyAsOf, digestCopyInfo } from '../lib/digest-copy.util';
import { digestFreshSince } from '../lib/digest-freshness.util';
import type { DigestListFields } from '../lib/digest-list-fields.util';
import { assertIsoDate, isClosedDay } from '../lib/digest-period.util';
import {
    assembleDigestStage,
    digestStageParts,
    type DigestStage,
    type DigestStageFrame,
} from '../lib/digest-stage.util';
import { digestPresentationsModeOf } from '../lib/digest-presentations-mode.util';
import { noDigestCheckpoint } from '../lib/digest-superseded.error';
import {
    digestRunOf,
    formatDigestTimings,
    stopwatch,
} from '../lib/digest-timings.util';
import type { DigestGenerateOptions } from '../types/digest-generate-options.type';
import {
    withDigestPresentations,
    type DigestDayPartitionsLoader,
} from './digest-day-partitions.loader';
import { DigestProgress } from './digest-progress';
import {
    digestTasksMeta,
    type DigestTasksSection,
} from './digest-tasks.section';

/** Что генерации нужно от дайджеста портала. */
export interface DigestGenerationContext {
    domain: string;
    fields: Pick<DigestListFields, 'catalog' | 'listId'>;
    /** Конверты результата; нет — ничего не пишется (тесты). */
    results?: Pick<ReportResultCacheService, 'setPartial' | 'setReady'>;
    /** Части дня и секция задач — с замками и проверкой этой генерации. */
    loader: Pick<DigestDayPartitionsLoader, 'loadBase' | 'loadPresentations'>;
    section: Pick<DigestTasksSection, 'readSettings' | 'load'>;
    logger: Pick<Logger, 'log' | 'warn'>;
}

/**
 * Одна генерация дайджеста по выборке (вынесено из DigestUseCase, чтобы он
 * не рос). Части строго по очереди, к Битриксу ничего параллельного:
 * A — основа (записи и план дня, звонки), B — задачи дня, затем «просрочено
 * сейчас» (последним: от него зависит только состав «Ø все»), C —
 * презентации и продажи (с `presentations: onDemand` — только готовые из
 * кэша, иначе раздел `deferred`). С `progressive` после A и после B клиент
 * получает промежуточный ответ (`partial`), если следующая часть не успела
 * за окно (`DigestProgress`); итог — как раньше (`ready`). Между частями — проверка
 * «Пересчитать» новее. Не Injectable: живёт одну генерацию.
 */
export class DigestGeneration {
    constructor(private readonly ctx: DigestGenerationContext) {}

    async run(
        filters: KpiDigestFiltersDto,
        options: DigestGenerateOptions = {},
    ): Promise<KpiDigestReportDto> {
        const { loader, section } = this.ctx;
        const totalMs = stopwatch();
        const date = assertIsoDate(filters.date);
        const now = options.now ?? new Date();
        const force = options.forceRefresh === true;
        const keepToday = options.keepToday === true;
        const checkpoint = options.checkpoint ?? noDigestCheckpoint;
        const warnings: string[] = [];

        // Открытый день: копия старше порога пересобирается. С живым фоном
        // порог — предельный возраст копии; без него — обычные буферы (части
        // дня и задачи раздельно), долгие копии прежнего включения не берутся.
        const closedDay = isClosedDay(date, now);
        const freshSince = digestFreshSince({
            closedDay,
            nowMs: now.getTime(),
            keepToday,
            copyMaxAgeMs: options.copyMaxAgeMs,
        });
        const partsTiming = { now, force, freshSince: freshSince.parts };
        const progress = this.progressOf(date, filters, options);

        const base = await loader.loadBase(date, partsTiming, warnings);
        await checkpoint();

        const settings = await section.readSettings();
        const frame = this.frameOf(
            date,
            filters,
            digestTasksMeta(null, settings?.enabled === true),
            // Подпись только про сегодня, только при готовой копии (живой
            // фон) и только по частям из кэша.
            closedDay || !keepToday ? null : now.getTime(),
        );
        // Ответ из уже готового: предупреждения — на момент начала части.
        const snapshot = (stage: DigestStage) => {
            const soFar = [...warnings];
            return () =>
                assembleDigestStage(
                    frame,
                    stage,
                    soFar,
                    new Date().toISOString(),
                );
        };

        const tasks = await progress.stage(
            snapshot({ base, tasks: null, presentations: null }),
            () =>
                section.load(
                    date,
                    filters,
                    [base.day, base.planned],
                    { now, force, keepToday, freshSince: freshSince.tasks },
                    warnings,
                    settings,
                ),
        );
        await checkpoint();

        // По требованию — только готовая из кэша, иначе `deferred`.
        const presentations = await progress.stage(
            snapshot({ base, tasks, presentations: null }),
            () =>
                loader.loadPresentations(
                    date,
                    partsTiming,
                    warnings,
                    digestPresentationsModeOf(options),
                ),
        );
        await checkpoint();

        const report = assembleDigestStage(
            frame,
            { base, tasks, presentations },
            warnings,
            new Date().toISOString(),
        );
        await this.ctx.results?.setReady(
            KPI_DIGEST_CACHE_APP,
            this.ctx.domain,
            this.resultKeyOf(date, filters),
            report,
            KPI_DIGEST_RESULT_TTL_SECONDS,
        );
        const parts = withDigestPresentations(base, presentations);
        this.ctx.logger.log(
            formatDigestTimings(
                this.ctx.domain,
                date,
                {
                    ...parts.timings,
                    ...tasks.timings,
                    totalMs: totalMs(),
                    copy: digestCopyInfo({
                        parts,
                        tasks: tasks.tasks,
                        startedAt: now.getTime(),
                        nowMs: Date.now(),
                    }),
                    partialsMs: progress.sentAtMs,
                },
                {
                    ...digestRunOf(filters.departament, force, options.attempt),
                    tasksUsers: tasks.userCount,
                },
            ),
        );
        return report;
    }

    /** Общее у всех шагов генерации; `copyStartedAt` null — без «Данные на». */
    private frameOf(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        pendingTasksMeta: KpiDigestTasksMetaDto,
        copyStartedAt: number | null,
    ): DigestStageFrame {
        return {
            date,
            departament: filters.departament,
            catalog: this.ctx.fields.catalog,
            listId: this.ctx.fields.listId,
            pendingTasksMeta,
            dataAsOf: stage =>
                copyStartedAt === null
                    ? null
                    : digestCopyAsOf({
                          parts: digestStageParts(stage),
                          tasks: stage.tasks?.tasks ?? null,
                          startedAt: copyStartedAt,
                      }),
        };
    }

    /**
     * Промежуточные ответы — только клиенту с `progressive`. Конверт
     * `partial` (короткий TTL) — тем же кэшем, что итог: у обычной задачи
     * при «Пересчитать» новее он не пишется (`guarded`), затем — `onPartial`.
     */
    private progressOf(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        options: DigestGenerateOptions,
    ): DigestProgress {
        const publish = async (report: KpiDigestReportDto) => {
            await this.ctx.results?.setPartial(
                KPI_DIGEST_CACHE_APP,
                this.ctx.domain,
                this.resultKeyOf(date, filters),
                report,
                KPI_DIGEST_PARTIAL_TTL_SECONDS,
            );
            await options.onPartial?.(report);
        };
        return new DigestProgress(
            options.progressive === true ? publish : null,
            options.partialGraceMs ?? KPI_DIGEST_PARTIAL_GRACE_MS,
            this.ctx.logger,
            `[${this.ctx.domain}] дайджест ${date}`,
        );
    }

    /** Ключ конверта результата выборки (тот же, что опрашивает контроллер). */
    private resultKeyOf(date: IsoDate, filters: KpiDigestFiltersDto): string {
        return buildDigestResultKey(
            date,
            buildReportUsersKey(filters.departament.map(user => user.ID)),
        );
    }
}
