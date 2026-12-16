/**
 * Задача зеркала планов в поля пользователя (очередь SALES_KPI_REPORT,
 * JobNames.SALES_KPI_PLAN_MIRROR, воркер — PlanMirrorProcessor в
 * kpi-report-sales). Задача всегда целая: ростер портала × все показатели,
 * пишутся только отличия. Откуда задача — в data.kind (журнал).
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import { PLAN_INT_MAX, planDomainKey } from './plan-days.const';

/**
 * Откуда задача: правка нормы, ночной обход, смена периода в конфиге,
 * сохранение старым окном планов, ручка «записать сейчас».
 */
export const PLAN_MIRROR_JOB_KINDS = [
    'edit',
    'nightly',
    'config',
    'targets',
    'manual',
] as const;
export type PlanMirrorJobKind = (typeof PLAN_MIRROR_JOB_KINDS)[number];
export const PLAN_MIRROR_JOB_KIND = Object.freeze(
    createEnumObject(PLAN_MIRROR_JOB_KINDS),
);

/**
 * Данные задачи — только портал и откуда задача: всё прочее (в том числе
 * момент первого отказа календаря) задача не несёт — она может слиться с
 * другой задачей того же круга, и ничего не потеряется.
 */
export interface PlanMirrorJob {
    domain: string;
    kind: PlanMirrorJobKind;
}

/** Префикс jobId задач зеркала. */
export const PLAN_MIRROR_JOB_ID_PREFIX = 'kpi-plan-mirror';

/**
 * jobId задачи зеркала: портал (нормализованный домен) и номер круга. В
 * одном круге у портала одна ждущая задача (повторная постановка — та же
 * задача, в том числе отсрочка воркером); воркер, начиная запись,
 * открывает новый круг — правка во время записи и его же отсрочка ставят
 * задачу нового круга, а не сливаются с уже идущей.
 */
export const planMirrorJobId = (domain: string, round: number): string =>
    `${PLAN_MIRROR_JOB_ID_PREFIX}:${planDomainKey(domain)}:${round}`;

/** Ручка «записать зеркало сейчас» (в тексте тревоги). */
export const PLAN_MIRROR_RUN_ROUTE = 'POST kpi-report/plans/mirror/run';

/** Тревога: зеркало окончательно не записано (после всех повторов). */
export const planMirrorFailedAlert = (
    domain: string,
    kind: PlanMirrorJobKind,
    attempts: number,
    reason: string,
): string =>
    `${domain}: поля планов пользователя не обновлены — зеркало (${kind}) ` +
    `не записано после ${attempts} попыток: ${reason}. Зеркало повторится ` +
    `ночью; записать сейчас — ${PLAN_MIRROR_RUN_ROUTE}.`;

/** Тревога: календарь не появился за 6 часов откладываний. */
export const planMirrorCalendarAlert = (
    domain: string,
    kind: PlanMirrorJobKind,
    since: string,
    reason: string,
): string =>
    `${domain}: поля планов пользователя не обновлены — зеркало (${kind}) ` +
    `откладывалось с ${since}: ${reason}. Зеркало повторится ночью; ` +
    `записать сейчас — ${PLAN_MIRROR_RUN_ROUTE}.`;

/** Сколько значений больше потолка поля перечислять в тревоге. */
export const PLAN_FIELD_OVERFLOW_ALERT_LIMIT = 10;

/** Что стало со значениями больше потолка поля — по месту. */
export const PLAN_FIELD_OVERFLOW_OUTCOME = {
    mirror: 'зеркало не записало их в поля пользователя, остальные поля записаны',
    targets:
        'старое окно планов (targets/get) показывает там пусто, остальное — по нормам',
} as const;
export type PlanFieldOverflowPlace = keyof typeof PLAN_FIELD_OVERFLOW_OUTCOME;

/**
 * Тревога: план по нормам больше потолка integer-поля плана (2³¹ − 1) —
 * обычно дневная или недельная норма денег, сложенная за год.
 */
export const planFieldOverflowAlert = (
    domain: string,
    place: PlanFieldOverflowPlace,
    items: readonly { userId: number; code: string; value: number }[],
): string => {
    const shown = items
        .slice(0, PLAN_FIELD_OVERFLOW_ALERT_LIMIT)
        .map(item => `сотрудник ${item.userId}, ${item.code} = ${item.value}`)
        .join('; ');
    const more =
        items.length > PLAN_FIELD_OVERFLOW_ALERT_LIMIT
            ? `; и ещё ${items.length - PLAN_FIELD_OVERFLOW_ALERT_LIMIT}`
            : '';
    return (
        `${domain}: план по нормам больше потолка поля плана пользователя ` +
        `(${PLAN_INT_MAX}) — ${PLAN_FIELD_OVERFLOW_OUTCOME[place]} ` +
        `(${shown}${more}). Проверьте срок и значение норм этих сотрудников.`
    );
};
