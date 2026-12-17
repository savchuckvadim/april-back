/**
 * «Сейчас действует», «кого заменит общая норма», «у кого останется своя»
 * и «у кого нормы нет» — тем же правилом, что расчёт плана (`pickNorm`):
 * из последней личной и последней общей версии с началом не позже дня
 * действует начавшая позже, при равной дате — личная. Чистые функции.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import type { PlanNormRecord } from './plan-days.types';
import {
    compareNormVersions,
    pickNorm,
    type PlanNormTimeline,
} from './plan-norm-select.util';

/** Откуда действующая норма сотрудника: личная, общая или нормы нет. */
export const PLAN_NORM_ACTING_SOURCES = ['personal', 'common', 'none'] as const;
export type PlanNormActingSource = (typeof PLAN_NORM_ACTING_SOURCES)[number];
export const PLAN_NORM_ACTING_SOURCE = Object.freeze(
    createEnumObject(PLAN_NORM_ACTING_SOURCES),
);

/** Действующая норма сотрудника по показателю на день. */
export interface PlanNormActing {
    userId: number;
    code: PlanIndicatorCode;
    /** Действующая версия; null — нормы нет. */
    normId: string | null;
    source: PlanNormActingSource;
}

/** Версии показателя: общие и личные по сотрудникам, ленты по возрастанию. */
interface PlanCodeTimelines {
    common: PlanNormRecord[];
    personal: Map<number, PlanNormRecord[]>;
}

/** Ленты версий одного показателя. */
function timelinesOf(ofCode: readonly PlanNormRecord[]): PlanCodeTimelines {
    const lines: PlanCodeTimelines = { common: [], personal: new Map() };
    for (const norm of ofCode) {
        if (norm.userId === null) {
            lines.common.push(norm);
            continue;
        }
        const own = lines.personal.get(norm.userId) ?? [];
        own.push(norm);
        lines.personal.set(norm.userId, own);
    }
    lines.common.sort(compareNormVersions);
    for (const own of lines.personal.values()) own.sort(compareNormVersions);
    return lines;
}

/** Ленты версий по показателям, у которых есть версии, — в порядке каталога. */
function timelinesByCode(
    norms: readonly PlanNormRecord[],
): Map<PlanIndicatorCode, PlanCodeTimelines> {
    const byCode = new Map<PlanIndicatorCode, PlanCodeTimelines>();
    for (const code of PLAN_INDICATOR_CODE_LIST) {
        const ofCode = norms.filter(norm => norm.code === code);
        if (ofCode.length) byCode.set(code, timelinesOf(ofCode));
    }
    return byCode;
}

const timelineOf = (
    lines: PlanCodeTimelines,
    userId: number,
): PlanNormTimeline => ({
    personal: lines.personal.get(userId) ?? [],
    common: lines.common,
});

const sourceOf = (norm: PlanNormRecord | null): PlanNormActingSource => {
    if (!norm) return PLAN_NORM_ACTING_SOURCE.none;
    return norm.userId === null
        ? PLAN_NORM_ACTING_SOURCE.common
        : PLAN_NORM_ACTING_SOURCE.personal;
};

/**
 * Действующая норма на день каждого сотрудника по каждому показателю, у
 * которого есть хоть одна версия (показатели без норм пропущены — у всех
 * было бы «нормы нет»). Порядок — показатели каталога, внутри — сотрудники
 * в порядке списка.
 */
export function actingNorms(
    norms: readonly PlanNormRecord[],
    userIds: readonly number[],
    day: string,
): PlanNormActing[] {
    return [...timelinesByCode(norms).entries()].flatMap(([code, lines]) =>
        userIds.map(userId => {
            const chosen = pickNorm(timelineOf(lines, userId), day);
            return {
                userId,
                code,
                normId: chosen?.id ?? null,
                source: sourceOf(chosen),
            };
        }),
    );
}

/**
 * Кого заменит новая общая норма показателя с даты `validFrom`: личные
 * версии, которые действовали бы в этот день (до новой общей) и начались
 * раньше него — общая с более поздней датой их перекроет. Личная с той же
 * датой остаётся (при равной дате важнее личная); сотрудник без личной
 * или с уже действующей общей — не в списке. По одной версии на
 * сотрудника, по возрастанию Bitrix ID.
 */
export function replacedByCommon(
    norms: readonly PlanNormRecord[],
    code: PlanIndicatorCode,
    validFrom: string,
): PlanNormRecord[] {
    const lines = timelinesOf(norms.filter(norm => norm.code === code));
    return [...lines.personal.keys()]
        .sort((a, b) => a - b)
        .flatMap(userId => {
            const chosen = pickNorm(timelineOf(lines, userId), validFrom);
            return chosen &&
                chosen.userId !== null &&
                chosen.validFrom < validFrom
                ? [chosen]
                : [];
        });
}

/**
 * Чьи личные версии показателя продолжат действовать и после новой общей
 * нормы с даты `validFrom`: личные с датой начала не раньше неё (с той же
 * датой — важнее личная; позже — начнётся позже и перекроет общую),
 * включая будущие. Из версий одного сотрудника с одной датой — только
 * созданная последней (остальные не действуют, пока она есть; «удалить»
 * её в общей норме удаляет и их — см. plan-norm-common-apply.util). По
 * возрастанию Bitrix ID, внутри — по дате начала.
 */
export function staysPersonalFrom(
    norms: readonly PlanNormRecord[],
    code: PlanIndicatorCode,
    validFrom: string,
): PlanNormRecord[] {
    const lines = timelinesOf(norms.filter(norm => norm.code === code));
    return [...lines.personal.entries()]
        .sort(([a], [b]) => a - b)
        .flatMap(([, own]) => {
            const lastOfDay = new Map<string, PlanNormRecord>();
            for (const norm of own) {
                if (norm.validFrom >= validFrom) {
                    lastOfDay.set(norm.validFrom, norm);
                }
            }
            return [...lastOfDay.values()];
        });
}

/**
 * Кто из `userIds` на день `day` по показателю без нормы вовсе — ни
 * личной, ни общей (тем же pickNorm). Порядок — как в списке.
 */
export function withoutNormOn(
    norms: readonly PlanNormRecord[],
    code: PlanIndicatorCode,
    userIds: readonly number[],
    day: string,
): number[] {
    const lines = timelinesOf(norms.filter(norm => norm.code === code));
    return userIds.filter(
        userId => pickNorm(timelineOf(lines, userId), day) === null,
    );
}

/**
 * Сотрудники «Сейчас действует»: сотрудники отделов продаж в периметре
 * (как строки календаря); структура не прочиталась (`sales` — null) — те,
 * у кого есть личные нормы в периметре. По возрастанию.
 */
export function actingUserIds(
    sales: readonly number[] | null,
    inPerimeter: (userId: number) => boolean,
    norms: readonly PlanNormRecord[],
): number[] {
    const candidates =
        sales ??
        norms.flatMap(norm => (norm.userId === null ? [] : [norm.userId]));
    return [...new Set(candidates)].filter(inPerimeter).sort((a, b) => a - b);
}
