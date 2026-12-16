/**
 * Задача зеркала планов в поля пользователя (очередь SALES_KPI_REPORT,
 * JobNames.SALES_KPI_PLAN_MIRROR, воркер — PlanMirrorProcessor в
 * kpi-report-sales). Задача всегда целая: ростер портала × все показатели,
 * пишутся только отличия. Откуда задача — в data.kind (журнал).
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import { planDomainKey } from './plan-days.const';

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

export interface PlanMirrorJob {
    domain: string;
    kind: PlanMirrorJobKind;
    /**
     * С какого момента (ISO 8601) задача откладывается из-за календаря
     * (календарь РФ только запасной или график портала временно не
     * читается); нет — календарь не подводил. Через 6 часов — тревога.
     */
    calendarSince?: string;
}

/** Префикс jobId задач зеркала. */
export const PLAN_MIRROR_JOB_ID_PREFIX = 'kpi-plan-mirror';

/**
 * jobId задачи зеркала: портал (нормализованный домен) и номер круга. В
 * одном круге у портала одна ждущая задача (повторная постановка — та же
 * задача); воркер, начиная запись, открывает новый круг — правка во время
 * записи ставит новую задачу, а не сливается с уже идущей.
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
