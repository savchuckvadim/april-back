import type {
    IPCategory,
    IStage,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { RelatedStage } from '../type/related.type';

type CategoryMeta = Pick<RelatedStage, 'categoryCode' | 'categoryTitle'>;

/** Стадии и воронки портала, по которым сделке из графа дают коды. */
export interface RelatedStageIndex {
    /** Полный STAGE_ID сделки (`C5:NEW`) → стадия портала. */
    byStageId: Map<string, RelatedStage>;
    /** CATEGORY_ID → код и название воронки. */
    byCategoryId: Map<string, CategoryMeta>;
}

type PortalCategory = Pick<
    IPCategory,
    'bitrixId' | 'code' | 'title' | 'name'
> & {
    stages?: Pick<IStage, 'bitrixId' | 'code' | 'title' | 'name' | 'color'>[];
};

/**
 * STAGE_ID в том виде, в каком его отдаёт Битрикс: у не-общей воронки —
 * `C{категория}:{стадия}`. В слепке стадия обычно хранится без префикса, но
 * встречается и полным STAGE_ID — второй раз префикс не клеим.
 */
const fullStageId = (
    categoryBitrixId: string,
    stageBitrixId: string,
): string =>
    stageBitrixId.includes(':') || !Number(categoryBitrixId)
        ? stageBitrixId
        : `C${categoryBitrixId}:${stageBitrixId}`;

export const buildRelatedStageIndex = (
    categories: readonly PortalCategory[],
): RelatedStageIndex => {
    const byStageId = new Map<string, RelatedStage>();
    const byCategoryId = new Map<string, CategoryMeta>();

    for (const category of categories) {
        const categoryId = String(category.bitrixId);
        const meta: CategoryMeta = {
            categoryCode: category.code,
            categoryTitle: category.title || category.name,
        };
        byCategoryId.set(categoryId, meta);

        const stages = category.stages ?? [];
        stages.forEach((stage, position) => {
            const bitrixId = fullStageId(categoryId, String(stage.bitrixId));
            byStageId.set(bitrixId, {
                bitrixId,
                code: stage.code,
                title: stage.title || stage.name,
                color: stage.color,
                ...meta,
                order: position,
                total: stages.length,
            });
        });
    }
    return { byStageId, byCategoryId };
};

/** CATEGORY_ID строки; нет поля — из префикса STAGE_ID, иначе общая (0). */
const categoryIdOf = (stageId: string, categoryId: unknown): string => {
    const raw =
        typeof categoryId === 'string' || typeof categoryId === 'number'
            ? String(categoryId).trim()
            : '';
    if (raw) return raw;
    const match = /^C(\d+):/.exec(stageId);
    return match ? match[1] : '0';
};

/**
 * Стадия сделки из графа. Стадии нет в слепке — воронку всё равно знаем по
 * CATEGORY_ID: без кода воронки фронт не узнаёт «ОП Основную», и шапка
 * берёт главной самую свежую сделку — например, презентацию (gsirk,
 * 09.12.2026).
 */
export const resolveRelatedStage = (
    index: RelatedStageIndex,
    stageId: string,
    categoryId: unknown,
): RelatedStage =>
    index.byStageId.get(stageId) ?? {
        bitrixId: stageId,
        ...index.byCategoryId.get(categoryIdOf(stageId, categoryId)),
    };
