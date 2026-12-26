/**
 * Роль процесса приложения: рабочий прод («active»), тёплый резерв
 * («standby») или репетиция («rehearsal»).
 *
 * Узел на другом хостере поднимает те же образы, но пока жив прод он
 * не должен действовать сам: не крутить кроны — иначе два стека параллельно
 * звонят в Битрикс, шлют уведомления и аудит сделок.
 *
 * - standby — кроны остановлены, воркеры очередей на паузе: приложение
 *   только отвечает на запросы.
 * - rehearsal — кроны остановлены, очереди работают: узел можно проверять
 *   вживую и под нагрузкой (отчёты, документы, события по WebSocket), но
 *   сам по расписанию он ничего не делает.
 *
 * Перевод узла в «active» — шаг переключения (infra/ha/README.md).
 */
export const APP_ROLE_ENV = 'APP_ROLE';

export const AppRole = {
    ACTIVE: 'active',
    STANDBY: 'standby',
    REHEARSAL: 'rehearsal',
} as const;

export type AppRole = (typeof AppRole)[keyof typeof AppRole];

export const APP_ROLE_VALUES: readonly AppRole[] = Object.values(AppRole);

const isAppRole = (value: string): value is AppRole =>
    (APP_ROLE_VALUES as readonly string[]).includes(value);

/**
 * Разбор значения `APP_ROLE`. Пусто — «active»: прод и локальный запуск
 * переменную не задают. Незнакомое значение — ошибка на старте: опечатка
 * в настройках узла не должна молча превратить резерв во второй прод.
 */
export const resolveAppRole = (raw: string | undefined): AppRole => {
    const value = raw?.trim().toLowerCase() ?? '';
    if (!value) {
        return AppRole.ACTIVE;
    }
    if (isAppRole(value)) {
        return value;
    }
    throw new Error(
        `${APP_ROLE_ENV}="${raw}" не распознан: допустимо ` +
            APP_ROLE_VALUES.join(' | '),
    );
};

/** Роль текущего процесса — из окружения. */
export const currentAppRole = (): AppRole =>
    resolveAppRole(process.env[APP_ROLE_ENV]);

/**
 * Рабочий прод. Только он занимает то, что существует в одном экземпляре
 * на всех: вебхук бота в Telegram, приём заявок с сайта в боевой чат.
 * У резерва и репетиции те же токены ботов — занять это вторым потоком
 * значит перехватить у прода. Спрашивать «не standby» нельзя: появится
 * ещё одна роль — и она молча получит права прода.
 */
export const isActiveRole = (role: AppRole): boolean => role === AppRole.ACTIVE;

/** Record по всем ролям: новая роль без строки здесь не соберётся. */
const QUEUES_WORK: Record<AppRole, boolean> = {
    [AppRole.ACTIVE]: true,
    [AppRole.STANDBY]: false,
    [AppRole.REHEARSAL]: true,
};

/** Разбирает ли процесс с этой ролью очереди. */
export const queuesWorkInRole = (role: AppRole): boolean => QUEUES_WORK[role];
