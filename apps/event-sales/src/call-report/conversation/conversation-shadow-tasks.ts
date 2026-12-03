import type { ConversationLogger } from './conversation-check-run';

/**
 * Теневые проверки в полёте. Путь разбора их не ждёт: проверка запускается
 * и идёт сама, а результат сборки возвращается сразу (у тени нет своего
 * срока — одна пара может ждать модель минутами). Дождаться их можно явно —
 * settled() отдаёт обещание всех проверок, запущенных до вызова (нужно
 * тестам).
 *
 * Отказ обещания проверки не остаётся необработанным: runShadowCheck сам
 * ловит свои сбои, здесь — ещё один перехват на случай, если сбой всё же
 * вышел наружу, и последний — если бросил сам журнал.
 *
 * Не `@Injectable`: держит только обещания проверок, данных звонков в нём
 * нет.
 */
export class ConversationShadowTasks {
    private readonly pending = new Set<Promise<void>>();

    constructor(private readonly logger: Pick<ConversationLogger, 'warn'>) {}

    /** Запустить проверку без ожидания. */
    start(check: () => Promise<void>): void {
        const task: Promise<void> = Promise.resolve()
            .then(check)
            .catch((error: unknown) => {
                this.logger.warn(
                    `Разговор из нескольких записей: теневая проверка прервалась, на разбор это не влияет: ${error instanceof Error ? error.message : String(error)}`,
                );
            })
            // Бросил сам журнал — тени больше нечего делать.
            .catch(() => undefined)
            .finally(() => {
                this.pending.delete(task);
            });
        this.pending.add(task);
    }

    /** Все проверки, запущенные до вызова, завершились (удачно или нет). */
    async settled(): Promise<void> {
        await Promise.all([...this.pending]);
    }
}
