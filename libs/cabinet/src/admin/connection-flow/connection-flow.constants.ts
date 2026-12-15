/**
 * Мастер «Подключение портала к April» в админке: шаги по порядку и их
 * состояние. Только чтение — сводка из уже существующих источников
 * (ключи портала, подключение локального приложения, кабинет, установка,
 * режим авторизации); в Битрикс24 мастер не ходит.
 */

/** Шаги подключения, по порядку. */
export const CONNECTION_FLOW_STEPS = [
    'webhook',
    'app_keys',
    'install',
    'organization',
    'widgets',
    'entities',
    'auth_mode',
] as const;
export type ConnectionFlowStepCode = (typeof CONNECTION_FLOW_STEPS)[number];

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
    webhook: 'Вебхук портала',
    app_keys: 'Ключи локального приложения',
    install: 'Приложение April установлено на портале',
    organization: 'Организация-клиент и владелец',
    widgets: 'Виджеты на портале',
    entities: 'Поля, смарт-процессы и справочники April',
    auth_mode: 'Бэкенд работает через приложение (OAuth)',
};

/** Шаг мастера: что это, в каком состоянии и что сделать. */
export interface ConnectionFlowStep {
    code: ConnectionFlowStepCode;
    title: string;
    status: ConnectionFlowStatus;
    /** Одна строка для человека: что сейчас на портале. */
    summary: string;
    /** Что сделать (или как проверить, если шаг сделан). */
    hint: string;
}

/** Подключение портала целиком: шаги по порядку. */
export interface ConnectionFlow {
    portalId: number;
    domain: string | null;
    steps: ConnectionFlowStep[];
}
