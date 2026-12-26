/** Имена метрик очередей. */
export const QUEUE_METRIC = {
    duration: 'queue_job_duration_seconds',
    wait: 'queue_job_wait_seconds',
    running: 'queue_jobs_running',
    backlog: 'queue_jobs',
    stalled: 'queue_jobs_stalled_total',
    strictOwner: 'queue_strict_owner',
} as const;

/** Состояния задач в `queue_jobs`: ждут, считаются, отложены. */
export const QUEUE_BACKLOG_STATES = ['waiting', 'active', 'delayed'] as const;

/** Вид задачи не указан: у очереди одно дело на имя. */
export const QUEUE_JOB_KIND_NONE = 'none';

/** Имён и видов задач в метках: берутся из кода, потолок — на всякий случай. */
export const QUEUE_JOB_NAMES_MAX = 40;
export const QUEUE_JOB_KINDS_MAX = 20;

/** От дочитки в пару секунд до ночного прохода в полчаса. */
export const QUEUE_DURATION_BUCKETS = [1, 3, 10, 30, 60, 180, 600, 1800];
/** Ожидание: доли секунды — норма, минута — человек уже ушёл. */
export const QUEUE_WAIT_BUCKETS = [0.5, 1, 2, 5, 15, 60, 300, 1800];

/** Сколько `/api/metrics` ждёт Redis: дольше — значение не отдаётся. */
export const QUEUE_BACKLOG_TIMEOUT_MS = 1_000;

/** DI-токен: очереди приложения, за которыми следят. */
export const OBSERVED_QUEUES = Symbol('OBSERVED_QUEUES');
