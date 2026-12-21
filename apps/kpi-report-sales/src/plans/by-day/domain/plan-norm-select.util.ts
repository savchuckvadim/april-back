/**
 * Выбор нормы на день: из последних версий с `valid_from ≤ день` — личной
 * сотрудника и «для всех» — действует начавшая действовать позже, при
 * равной дате — личная (решение координатора 15.12). Версии одного
 * адресата с одной датой начала упорядочены по моменту создания (затем по
 * id): действует созданная позже. Чистые функции.
 */
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import type { PlanNormRecord } from './plan-days.types';

/** Порядок версий: дата начала, момент создания, id. */
export const compareNormVersions = (
    a: PlanNormRecord,
    b: PlanNormRecord,
): number =>
    a.validFrom.localeCompare(b.validFrom) ||
    a.createdAt - b.createdAt ||
    a.id.localeCompare(b.id);

/** Версии нормы одного адресата по возрастанию — для выбора по дню. */
export interface PlanNormTimeline {
    personal: PlanNormRecord[];
    common: PlanNormRecord[];
}

/** Последняя версия с началом не позже дня; нет — null. */
function latestUpTo(
    versions: readonly PlanNormRecord[],
    day: string,
): PlanNormRecord | null {
    let found: PlanNormRecord | null = null;
    for (const version of versions) {
        if (version.validFrom > day) break;
        found = version;
    }
    return found;
}

/**
 * Норма на день: из последней личной и последней «для всех» (каждая — с
 * началом не позже дня) действует та, что начала действовать позже; при
 * одной дате начала — личная. Так общая норма с 01.01 перекрывает
 * перенесённые личные «действует всегда», а личная с 10.01 — общую.
 * Нет ни одной — null.
 */
export function pickNorm(
    timeline: PlanNormTimeline,
    day: string,
): PlanNormRecord | null {
    const personal = latestUpTo(timeline.personal, day);
    const common = latestUpTo(timeline.common, day);
    if (!personal || !common) return personal ?? common;
    return personal.validFrom >= common.validFrom ? personal : common;
}

/**
 * Норма сотрудника и показателя по всем версиям: личные и общие, каждая
 * лента по возрастанию.
 */
export function normTimeline(
    norms: readonly PlanNormRecord[],
    userId: number,
    code: PlanIndicatorCode,
): PlanNormTimeline {
    const ofCode = norms.filter(norm => norm.code === code);
    return {
        personal: ofCode
            .filter(norm => norm.userId === userId)
            .sort(compareNormVersions),
        common: ofCode
            .filter(norm => norm.userId === null)
            .sort(compareNormVersions),
    };
}
