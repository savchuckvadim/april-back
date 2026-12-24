/**
 * Презентации дайджеста по требованию (решение владельца 22.12.2026):
 * часть C — презентации и продажи дня — самая дорогая для Битрикса (≈17 с
 * на Воронеже), а нужна только на вкладках «Презентации» и «Продажи». Фон
 * готовой копии по-прежнему прогревает её раз в N минут.
 */
import {
    KPI_DIGEST_SECTION_STATUS,
    KPI_DIGEST_SECTION_STATUSES,
} from './digest-progressive.const';

/**
 * Когда считать часть C:
 *  - now — сразу, как раньше (по умолчанию: старый фронт без флага);
 *  - onDemand — только если она уже готова в кэше (фон, прошлое открытие);
 *    иначе не считать — раздел `deferred`, фронт попросит `now` при
 *    открытии вкладки.
 */
export const KPI_DIGEST_PRESENTATIONS_MODES = ['now', 'onDemand'] as const;
export type KpiDigestPresentationsMode =
    (typeof KPI_DIGEST_PRESENTATIONS_MODES)[number];

/** Значения режимов (без строк в коде). */
export const KPI_DIGEST_PRESENTATIONS_MODE = {
    now: 'now',
    onDemand: 'onDemand',
} as const satisfies Record<
    KpiDigestPresentationsMode,
    KpiDigestPresentationsMode
>;

/**
 * Состояние раздела презентаций: как у прочих разделов дайджеста и
 * deferred — по требованию не считались (`onDemand`, готовых в кэше нет).
 * Бывает и в итоговом ответе: такой итог запросу `now` не полный.
 */
export const KPI_DIGEST_PRESENTATIONS_SECTION_STATUSES = [
    ...KPI_DIGEST_SECTION_STATUSES,
    'deferred',
] as const;
export type KpiDigestPresentationsSectionStatus =
    (typeof KPI_DIGEST_PRESENTATIONS_SECTION_STATUSES)[number];

/** Значения состояний раздела презентаций (без строк в коде). */
export const KPI_DIGEST_PRESENTATIONS_SECTION_STATUS = {
    ...KPI_DIGEST_SECTION_STATUS,
    deferred: 'deferred',
} as const satisfies Record<
    KpiDigestPresentationsSectionStatus,
    KpiDigestPresentationsSectionStatus
>;
