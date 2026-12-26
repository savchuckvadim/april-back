/**
 * Мастер «Подключение портала к April» в админке: шаги по порядку и их
 * состояние. Только чтение — сводка из уже существующих источников
 * (ключи портала, ключи локального приложения, кабинет, установка,
 * режим авторизации); в Битрикс24 мастер не ходит.
 */

/** Шаги подключения, по порядку. */
export const CONNECTION_FLOW_STEPS = [
    'client',
    'owner',
    'webhook',
    'app_keys',
    'install',
    'employees',
    'widgets',
    'entities',
    'auth_mode',
] as const;
export type ConnectionFlowStepCode = (typeof CONNECTION_FLOW_STEPS)[number];

/**
 * Необязательные шаги: портал считается подключённым и без них. В счёт
 * готовности и в «с чего продолжить» на доске они не входят.
 */
export const CONNECTION_FLOW_OPTIONAL_STEPS: readonly ConnectionFlowStepCode[] =
    ['employees'];

export const isOptionalFlowStep = (code: ConnectionFlowStepCode): boolean =>
    CONNECTION_FLOW_OPTIONAL_STEPS.includes(code);

/**
 * Состояние шага: `done` — сделано; `todo` — нужно сделать; `warn` —
 * сделано с оговоркой или что-то сломалось; `blocked` — пока нельзя,
 * сначала нужен другой шаг (или решение April).
 */
export const CONNECTION_FLOW_STATUSES = [
    'done',
    'todo',
    'warn',
    'blocked',
] as const;
export type ConnectionFlowStatus = (typeof CONNECTION_FLOW_STATUSES)[number];

/** Название шага в админке. */
export const CONNECTION_FLOW_STEP_TITLES: Record<
    ConnectionFlowStepCode,
    string
> = {
    client: 'Клиент и портал',
    owner: 'Владелец кабинета',
    webhook: 'Вебхук портала',
    app_keys: 'Ключи локального приложения',
    install: 'Приложение April установлено',
    employees: 'Сотрудники',
    widgets: 'Виджеты на портале',
    entities: 'Поля, смарт-процессы и справочники',
    auth_mode: 'Бэкенд работает через приложение (OAuth)',
};

/**
 * Откуда портал появился: `manual` — завёл сотрудник April в админке;
 * `self_installed` — клиент сам установил приложение April.
 */
export const CONNECTION_ORIGINS = ['manual', 'self_installed'] as const;
export type ConnectionOrigin = (typeof CONNECTION_ORIGINS)[number];

/**
 * Допуск портала к сервису: `not_required` — заведён нами, одобрять нечего;
 * `pending` — ждёт решения April; `approved` — одобрен; `blocked` — отключён.
 */
export const CONNECTION_APPROVALS = [
    'not_required',
    'pending',
    'approved',
    'blocked',
] as const;
export type ConnectionApproval = (typeof CONNECTION_APPROVALS)[number];

/** Организация-клиент портала. */
export interface ConnectionClient {
    id: number;
    name: string;
}

/** Шаг мастера: что это, в каком состоянии и что сделать. */
export interface ConnectionFlowStep {
    code: ConnectionFlowStepCode;
    title: string;
    status: ConnectionFlowStatus;
    /** Одна строка для человека: что сейчас на портале. */
    summary: string;
    /** Что сделать (или как проверить, если шаг сделан). */
    hint: string;
    /** Ждём клиента: своё мы сделали, дальше по шагам можно идти. */
    waiting: boolean;
}

/** Портал, который подключают: чей он, откуда и допущен ли. */
export interface ConnectionPortal {
    portalId: number;
    domain: string | null;
    client: ConnectionClient | null;
    origin: ConnectionOrigin;
    approval: ConnectionApproval;
}

/** Подключение портала целиком: шаги по порядку. */
export interface ConnectionFlow extends ConnectionPortal {
    steps: ConnectionFlowStep[];
}
