/**
 * Дайджест по частям (контракт владельца 18.12.2026, поправки 22.12):
 * сначала основа (записи и план дня, звонки), потом задачи (задачи дня, затем
 * «просрочено сейчас»), последними — презентации и продажи. После основы и
 * после задач клиент с флагом `progressive` получает промежуточный ответ
 * (`partial`), итог — как раньше.
 */
import type { KpiDigestResponseStatus } from './digest.const';

/**
 * Статус промежуточного ответа: в конверте POST, в теле WS
 * `kpi-report:digest:partial` и в конверте кэша результата.
 */
export const KPI_DIGEST_PARTIAL_STATUS =
    'partial' as const satisfies KpiDigestResponseStatus;

/**
 * Состояние раздела дайджеста в ответе:
 *  - ready — посчитан;
 *  - pending — ещё считается (только в промежуточном ответе; в итоговом не
 *    бывает);
 *  - failed — сбой, причина в предупреждениях (fail-open, остальное есть);
 *  - off — раздел выключен на портале (задачи: настройка или нет группы
 *    задач обзвона).
 */
export const KPI_DIGEST_SECTION_STATUSES = [
    'ready',
    'pending',
    'failed',
    'off',
] as const;
export type KpiDigestSectionStatus =
    (typeof KPI_DIGEST_SECTION_STATUSES)[number];

/** Значения состояний раздела (без строк в коде). */
export const KPI_DIGEST_SECTION_STATUS = {
    ready: 'ready',
    pending: 'pending',
    failed: 'failed',
    off: 'off',
} as const satisfies Record<KpiDigestSectionStatus, KpiDigestSectionStatus>;

/**
 * TTL промежуточного конверта: живёт до итога, но зависшая задача (выкладка,
 * падение процесса) не оставляет его надолго — опрос снова поставит расчёт.
 */
export const KPI_DIGEST_PARTIAL_TTL_SECONDS = 10 * 60;

/**
 * Следующая часть успела за это время (взята из готовой копии или базы) —
 * промежуточный ответ не шлём: клиент сразу получит следующий (решение
 * владельца: «всё из готовой копии — сразу итог»). Не успела — промежуточный
 * уходит, пока она считается.
 */
export const KPI_DIGEST_PARTIAL_GRACE_MS = 500;
