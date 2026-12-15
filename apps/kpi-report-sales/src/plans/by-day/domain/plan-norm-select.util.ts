/**
 * Выбор нормы на день: последняя версия с `valid_from ≤ день` — сначала
 * личная сотрудника, если её нет — «для всех». Версии с одной датой
 * начала упорядочены по моменту создания (затем по id): действует
 * созданная позже. Чистые функции.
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

/** Норма на день: личная важнее «для всех»; нет ни одной — null. */
export function pickNorm(
    timeline: PlanNormTimeline,
    day: string,
): PlanNormRecord | null {
    return (
        latestUpTo(timeline.personal, day) ?? latestUpTo(timeline.common, day)
    );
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
