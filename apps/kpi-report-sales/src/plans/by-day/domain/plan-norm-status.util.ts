/**
 * Состояние версии нормы на «сегодня» портала — для списка норм с
 * историей: действует, заменена более поздней версией того же адресата
 * (сотрудник или «для всех») и показателя, или ещё не началась (будущую
 * можно удалить). Чистые функции.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import type { PlanNormRecord } from './plan-days.types';
import { compareNormVersions } from './plan-norm-select.util';

export const PLAN_NORM_STATUSES = ['active', 'superseded', 'future'] as const;
export type PlanNormStatus = (typeof PLAN_NORM_STATUSES)[number];
export const PLAN_NORM_STATUS = Object.freeze(
    createEnumObject(PLAN_NORM_STATUSES),
);

const addresseeKey = (norm: PlanNormRecord): string =>
    `${norm.userId ?? 'all'}|${norm.code}`;

/** id версии → состояние на день `today`. */
export function normStatuses(
    norms: readonly PlanNormRecord[],
    today: string,
): Map<string, PlanNormStatus> {
    const statuses = new Map<string, PlanNormStatus>();
    const groups = new Map<string, PlanNormRecord[]>();
    for (const norm of norms) {
        const key = addresseeKey(norm);
        groups.set(key, [...(groups.get(key) ?? []), norm]);
    }
    for (const versions of groups.values()) {
        const started = [...versions]
            .filter(norm => norm.validFrom <= today)
            .sort(compareNormVersions);
        const active = started[started.length - 1];
        for (const norm of versions) {
            if (norm.validFrom > today) {
                statuses.set(norm.id, PLAN_NORM_STATUS.future);
            } else {
                statuses.set(
                    norm.id,
                    norm === active
                        ? PLAN_NORM_STATUS.active
                        : PLAN_NORM_STATUS.superseded,
                );
            }
        }
    }
    return statuses;
}
