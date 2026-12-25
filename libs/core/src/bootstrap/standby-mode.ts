import { INestApplication, Logger, LoggerService, Type } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';

/** Что именно остановил режим ожидания — для лога и тестов. */
export interface StandbyReport {
    readonly cronJobs: readonly string[];
    readonly intervals: readonly string[];
    readonly timeouts: readonly string[];
    readonly queues: readonly string[];
}

/** Остановленное расписание — общая часть отчётов резерва и репетиции. */
export type ScheduleReport = Pick<
    StandbyReport,
    'cronJobs' | 'intervals' | 'timeouts'
>;

/**
 * Очередь Bull глазами режима ожидания: имя и локальная пауза.
 * Структурный тип вместо `Queue` из `bull`: core не зависит от очередей,
 * а нужен один метод.
 */
export interface PausableQueue {
    readonly name: string;
    pause(isLocal?: boolean, doNotWaitActive?: boolean): Promise<void>;
}

/** Так `@nestjs/bull` именует DI-токены очередей (getQueueToken). */
const BULL_QUEUE_TOKEN_PREFIX = 'BullQueue_';

const isPausableQueue = (value: unknown): value is PausableQueue =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PausableQueue).name === 'string' &&
    typeof (value as PausableQueue).pause === 'function';

/**
 * Очереди Bull из DI-контейнера: провайдеры с токеном `BullQueue_<имя>`.
 * Один инстанс может быть зарегистрирован в нескольких модулях — считаем
 * его один раз.
 */
export const collectBullQueues = (
    container: ModulesContainer,
): PausableQueue[] => {
    const queues = new Set<PausableQueue>();
    for (const module of container.values()) {
        for (const [token, wrapper] of module.providers) {
            if (
                typeof token !== 'string' ||
                !token.startsWith(BULL_QUEUE_TOKEN_PREFIX)
            ) {
                continue;
            }
            const instance: unknown = wrapper.instance;
            if (isPausableQueue(instance)) {
                queues.add(instance);
            }
        }
    }
    return [...queues];
};

/**
 * Остановить всё расписание приложения. Реестра нет (приложение без
 * `ScheduleModule.forRoot()`) — останавливать нечего.
 */
export const stopSchedule = async (
    registry: SchedulerRegistry | undefined,
): Promise<ScheduleReport> => {
    if (!registry) {
        return { cronJobs: [], intervals: [], timeouts: [] };
    }
    const cronJobs: string[] = [];
    for (const [name, job] of registry.getCronJobs()) {
        await job.stop();
        cronJobs.push(name);
    }
    const intervals = registry.getIntervals();
    intervals.forEach(name => registry.deleteInterval(name));
    const timeouts = registry.getTimeouts();
    timeouts.forEach(name => registry.deleteTimeout(name));
    return { cronJobs, intervals, timeouts };
};

/**
 * Пауза воркеров очередей только в этом процессе (`isLocal`): состояние
 * очереди в Redis не трогаем — на зеркале это реплика, и она только для
 * чтения. Активных задач на старте нет, ждать их незачем.
 *
 * Все очереди сразу, не по одной: пауза переподключает соединение воркера,
 * и у event-sales (46 очередей) по одной это занимало 8,7 с — всё это время
 * последние очереди списка могли забрать задачу у рабочего узла.
 */
export const pauseQueues = async (
    queues: readonly PausableQueue[],
): Promise<string[]> => {
    await Promise.all(queues.map(queue => queue.pause(true, true)));
    return queues.map(queue => queue.name);
};

const list = (names: readonly string[]): string =>
    names.length ? `${names.length} (${names.join(', ')})` : 'нет';

/** Строки отчёта об остановленном расписании. */
export const formatScheduleLines = (report: ScheduleReport): string[] => [
    `• кроны остановлены: ${list(report.cronJobs)}`,
    `• интервалы сняты: ${list(report.intervals)}`,
    `• таймауты сняты: ${list(report.timeouts)}`,
];

/** Текст предупреждения о режиме ожидания для лога и Telegram. */
export const formatStandbyReport = (report: StandbyReport): string =>
    [
        '⏸ Режим ожидания (APP_ROLE=standby): приложение отвечает, но само не действует.',
        ...formatScheduleLines(report),
        `• воркеры очередей на паузе: ${list(report.queues)}`,
    ].join('\n');

/**
 * Провайдер, который есть в любом приложении (`ModulesContainer` — ядро Nest).
 * Для провайдеров, которых может не быть, не годится: app обёрнут в
 * ExceptionsZone-proxy (abortOnError), и `get` несуществующего токена
 * завершает процесс раньше, чем сработает catch.
 */
const optionalProvider = <T>(
    app: INestApplication,
    token: Type<T> | string | symbol,
): T | undefined => {
    try {
        return app.get<T>(token, { strict: false });
    } catch {
        return undefined;
    }
};

const isSchedulerRegistry = (value: unknown): value is SchedulerRegistry =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SchedulerRegistry).getCronJobs === 'function';

/**
 * Реестр расписания из контейнера модулей, без `app.get`: в приложении без
 * `ScheduleModule` его нет, а `app.get(SchedulerRegistry)` там роняет процесс
 * («Nest could not find SchedulerRegistry element», exit 1 — так падали
 * back, admin, pbx, rq, pbx-install, cabinet на зеркале).
 */
export const findSchedulerRegistry = (
    container: ModulesContainer,
): SchedulerRegistry | undefined => {
    for (const module of container.values()) {
        const instance: unknown =
            module.providers.get(SchedulerRegistry)?.instance;
        if (isSchedulerRegistry(instance)) {
            return instance;
        }
    }
    return undefined;
};

const modulesContainerOf = (
    app: INestApplication,
): ModulesContainer | undefined =>
    optionalProvider<ModulesContainer>(app, ModulesContainer);

/**
 * Остановить расписание уже инициализированного приложения — общий шаг
 * резерва и репетиции.
 */
export const stopAppSchedule = (
    app: INestApplication,
): Promise<ScheduleReport> => {
    const container = modulesContainerOf(app);
    return stopSchedule(
        container ? findSchedulerRegistry(container) : undefined,
    );
};

/**
 * Перевести уже инициализированное приложение в режим ожидания: кроны,
 * интервалы и таймауты остановлены, воркеры Bull на локальной паузе.
 * Вызывать после `app.init()`: кроны и воркеры регистрируются в хуках
 * жизненного цикла, до инициализации их просто нет.
 */
export const applyStandbyMode = async (
    app: INestApplication,
    logger: LoggerService = new Logger('StandbyMode'),
): Promise<StandbyReport> => {
    const schedule = await stopAppSchedule(app);
    const container = modulesContainerOf(app);
    const queues = await pauseQueues(
        container ? collectBullQueues(container) : [],
    );
    const report: StandbyReport = { ...schedule, queues };
    logger.warn(formatStandbyReport(report), { telegram: true });
    return report;
};
