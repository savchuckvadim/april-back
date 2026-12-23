/**
 * Ответ дайджеста на любом шаге частей (чистые функции): после основы,
 * после задач и итог — одной сборкой (`assembleDigest`), разница только в
 * том, какие части уже есть. Чего нет — раздел `pending`.
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import { KPI_DIGEST_SECTION_STATUS } from '../constants/digest-progressive.const';
import {
    KPI_DIGEST_PRESENTATIONS_SECTION_STATUS,
    type KpiDigestPresentationsSectionStatus,
} from '../constants/digest-presentations-mode.const';
import type {
    KpiDigestCatalogDto,
    KpiDigestReportDto,
} from '../dto/digest-response.dto';
import type { KpiDigestSectionsDto } from '../dto/digest-sections.dto';
import type { KpiDigestTasksMetaDto } from '../dto/digest-tasks.dto';
import {
    withDigestPresentations,
    type DigestDayBase,
    type DigestDayPresentations,
} from '../use-cases/digest-day-partitions.loader';
import type { DigestTasksSectionResult } from '../use-cases/digest-tasks.section';
import { assembleDigest } from './digest-assemble.util';
import type { DigestCopyDayParts } from './digest-copy.util';

/** Что из частей дня уже посчитано. */
export interface DigestStage {
    /** Часть A — всегда есть. */
    base: DigestDayBase;
    /** Часть B (задачи дня и «просрочено»); null — ещё считается. */
    tasks: DigestTasksSectionResult | null;
    /**
     * Часть C (презентации и продажи); null — ещё считается; `deferred` —
     * по требованию не считалась.
     */
    presentations: DigestDayPresentations | null;
}

/** Общее у всех шагов одной генерации. */
export interface DigestStageFrame {
    date: IsoDate;
    departament: readonly BXUserDto[];
    catalog: KpiDigestCatalogDto;
    listId: string;
    /** Метаданные задач, пока часть B считается (включены ли задачи). */
    pendingTasksMeta: KpiDigestTasksMetaDto;
    /** «Данные на» по уже готовым частям; null — подпись не нужна. */
    dataAsOf: (stage: DigestStage) => string | null;
}

/** Общие части дня шага: основа и, если уже есть, презентации. */
export function digestStageParts(stage: DigestStage): DigestCopyDayParts {
    return stage.presentations
        ? withDigestPresentations(stage.base, stage.presentations)
        : stage.base;
}

/** Состояние разделов задач и презентаций на этом шаге. */
export function digestSectionsOf(stage: DigestStage): KpiDigestSectionsDto {
    return {
        tasks: stage.tasks?.status ?? KPI_DIGEST_SECTION_STATUS.pending,
        presentations: presentationsStatusOf(stage.presentations),
    };
}

/** Ещё считаются, отложены (по требованию), посчитаны или сбой. */
function presentationsStatusOf(
    presentations: DigestDayPresentations | null,
): KpiDigestPresentationsSectionStatus {
    if (!presentations) return KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.pending;
    if (presentations.deferred) {
        return KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.deferred;
    }
    return presentations.value
        ? KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.ready
        : KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.failed;
}

/**
 * Ответ шага: части, которых ещё нет, — null (задачи, «просрочено»,
 * презентации), их разделы — `pending`. Итог — тот же вызов со всеми частями.
 */
export function assembleDigestStage(
    frame: DigestStageFrame,
    stage: DigestStage,
    warnings: readonly string[],
    generatedAt: string,
): KpiDigestReportDto {
    const { base, tasks } = stage;
    return assembleDigest({
        date: frame.date,
        departament: frame.departament,
        day: base.day,
        planned: base.planned,
        calls: base.calls,
        presentations: stage.presentations?.value ?? null,
        overdue: tasks?.overdue ?? null,
        tasks: tasks?.tasks ?? null,
        tasksMeta: tasks?.tasksMeta ?? frame.pendingTasksMeta,
        catalog: frame.catalog,
        listId: frame.listId,
        warnings,
        generatedAt,
        dataAsOf: frame.dataAsOf(stage),
        sections: digestSectionsOf(stage),
    });
}
