/**
 * Состояние версии нормы на «сегодня» портала — для списка норм с
 * историей: действует; перекрыта общей нормой (личная версия, которая
 * действовала бы для своего сотрудника, но общая норма того же показателя
 * начала действовать позже неё и не позже сегодня — то же правило, что
 * pickNorm: при одной дате начала важнее личная); заменена более поздней
 * версией того же адресата (сотрудник или «для всех») и показателя; ещё не
 * началась (будущую можно удалить). Общая норма, которую у кого-то
 * перекрывает личная, остаётся «действует» — она адресована всем.
 * Чистые функции.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import type { PlanNormRecord } from './plan-days.types';
import {
    compareNormVersions,
    pickNorm,
    type PlanNormTimeline,
} from './plan-norm-select.util';

export const PLAN_NORM_STATUSES = [
    'active',
    'superseded',
    'future',
    'overridden',
] as const;
export type PlanNormStatus = (typeof PLAN_NORM_STATUSES)[number];
export const PLAN_NORM_STATUS = Object.freeze(
    createEnumObject(PLAN_NORM_STATUSES),
);

/** Состояние версии; у перекрытой — с какого дня действует общая норма. */
export interface PlanNormState {
    status: PlanNormStatus;
    /** overridden — дата начала перекрывающей общей нормы; иначе null. */
    overriddenFrom: string | null;
}

/** Состояние будущей версии (и только что удалённой — она была будущей). */
export const PLAN_NORM_FUTURE_STATE: Readonly<PlanNormState> = Object.freeze({
    status: PLAN_NORM_STATUS.future,
    overriddenFrom: null,
});

const stateOf = (
    status: PlanNormStatus,
    overriddenFrom: string | null = null,
): PlanNormState => ({ status, overriddenFrom });

const addresseeKey = (userId: number | null, code: PlanIndicatorCode): string =>
    `${userId ?? 'all'}|${code}`;

/** Версии по адресату и показателю, каждая группа — по возрастанию. */
function versionsByAddressee(
    norms: readonly PlanNormRecord[],
): Map<string, PlanNormRecord[]> {
    const groups = new Map<string, PlanNormRecord[]>();
    for (const norm of norms) {
        const key = addresseeKey(norm.userId, norm.code);
        groups.set(key, [...(groups.get(key) ?? []), norm]);
    }
    for (const versions of groups.values()) versions.sort(compareNormVersions);
    return groups;
}

/**
 * Состояние версии адресата: own — действующая среди его собственных
 * версий, chosen — что выбирает pickNorm с учётом общих норм показателя.
 */
function versionState(
    norm: PlanNormRecord,
    own: PlanNormRecord | null,
    chosen: PlanNormRecord | null,
    today: string,
): PlanNormState {
    if (norm.validFrom > today) return { ...PLAN_NORM_FUTURE_STATE };
    if (norm !== own) return stateOf(PLAN_NORM_STATUS.superseded);
    if (chosen && chosen !== norm) {
        return stateOf(PLAN_NORM_STATUS.overridden, chosen.validFrom);
    }
    return stateOf(PLAN_NORM_STATUS.active);
}

/** id версии → состояние на день `today`. */
export function normStatuses(
    norms: readonly PlanNormRecord[],
    today: string,
): Map<string, PlanNormState> {
    const groups = versionsByAddressee(norms);
    const states = new Map<string, PlanNormState>();
    for (const versions of groups.values()) {
        const { userId, code } = versions[0];
        const timeline: PlanNormTimeline =
            userId === null
                ? { personal: [], common: versions }
                : {
                      personal: versions,
                      common: groups.get(addresseeKey(null, code)) ?? [],
                  };
        const own = pickNorm({ personal: versions, common: [] }, today);
        const chosen = pickNorm(timeline, today);
        for (const norm of versions) {
            states.set(norm.id, versionState(norm, own, chosen, today));
        }
    }
    return states;
}
