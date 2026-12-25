/**
 * Готовность узла обслуживать клиентов (GET /api/health/ready).
 *
 * В отличие от /api/health (процесс жив — для Docker), здесь проверяются база и Redis.
 * По этой ручке DNS-сторожа решают, оставлять ли узел в DNS, поэтому:
 *  - Битрикс, Telegram и AI не проверяются: их сбой одинаков для всех узлов,
 *    иначе сторожа убрали бы из DNS все узлы разом;
 *  - в ответе нет адресов и текстов ошибок базы — только коды причин.
 */

/** Как проверять базу. */
export const ReadinessMode = {
    /** Одна база (нынешний прод, управляемая MySQL): достаточно SELECT 1. */
    SINGLE: 'single',
    /**
     * InnoDB Cluster через MySQL Router: тот, к кому привёл Router, должен быть PRIMARY и
     * видеть ONLINE большинство группы (и не меньше двух узлов). Флаг super_read_only не годится:
     * отрезанный от группы главный отвечает super_read_only=0, хотя записать ничего не может.
     *
     * Один недоступный участник при живом большинстве — не отказ: группа пишет дальше. Раньше
     * правило было «ни одного UNREACHABLE», и 25.12.2026 обрыв связи между двумя узлами на 72 с
     * снял готовность со всех трёх: состав группы у всех читается с одного главного.
     */
    CLUSTER: 'cluster',
} as const;

export type ReadinessMode = (typeof ReadinessMode)[keyof typeof ReadinessMode];

export const READINESS_MODE_ENV = 'HEALTH_READY_MODE';
/** Файл-флаг «вывод из работы»: пока он есть, узел отвечает 503 (выкладка, обслуживание). */
export const READINESS_DRAIN_FILE_ENV = 'HEALTH_DRAIN_FILE';
export const DEFAULT_DRAIN_FILE = '/tmp/april-drain';

/** Таймаут одной проверки и время жизни кэша ответа. */
export const READINESS_CHECK_TIMEOUT_MS = 2000;
export const READINESS_CACHE_MS = 2000;

/** Коды причин отказа — без текстов ошибок и адресов. */
export type ReadinessReason =
    | 'timeout'
    | 'error'
    | 'not_primary'
    | 'no_majority'
    | 'unexpected_reply';

export interface CheckResult {
    /** true — прошла; false — провалена; null — проверка не настроена в этом приложении. */
    ok: boolean | null;
    ms: number;
    reason?: ReadinessReason;
}

export interface ReadinessResult {
    ok: boolean;
    mode: ReadinessMode;
    draining: boolean;
    checks: { db: CheckResult; redis: CheckResult };
    checkedAt: string;
}

/** Состав группы глазами узла, к которому привёл Router. */
export interface GroupView {
    role: string | null;
    /** Участники в состоянии ONLINE (главный считает и себя). */
    online: number;
    /** Все участники группы в любом состоянии, включая UNREACHABLE и RECOVERING. */
    total: number;
}

/** Разбор режима. Пусто — single; незнакомое значение — ошибка на старте, а не тихий single. */
export function resolveReadinessMode(raw: string | undefined): ReadinessMode {
    const value = (raw ?? '').trim();
    if (value === '') return ReadinessMode.SINGLE;
    if (value === ReadinessMode.SINGLE || value === ReadinessMode.CLUSTER)
        return value;
    throw new Error(
        `${READINESS_MODE_ENV}: ожидается «single» или «cluster», получено «${value}»`,
    );
}

/** Решение по составу группы (режим cluster). Чистая функция — проверяется тестами без базы. */
export function evaluateGroupView(view: GroupView): ReadinessReason | null {
    if (view.role !== 'PRIMARY') return 'not_primary';
    // Большинство — больше половины всех участников; узел в одиночку готовым не считается
    if (view.online < 2 || view.online * 2 <= view.total) return 'no_majority';
    return null;
}
