/**
 * Ответ Redis или `fallback`, если Redis не ответил за `ms` или упал.
 *
 * Зачем: ioredis при обрыве связи держит команду в очереди и повторяет
 * подключение по нескольку секунд (redis.config.ts). Кэш, который ждёт
 * Redis дольше, чем стоит сама сборка из базы, только замедляет ответ.
 * Брошенная команда дорабатывает в фоне, её ошибка гасится здесь же.
 */
export async function withRedisTimeout<T>(
    work: Promise<T>,
    ms: number,
    fallback: T,
): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<T>(resolve => {
        timer = setTimeout(() => resolve(fallback), ms);
    });
    try {
        return await Promise.race([work.catch(() => fallback), timeout]);
    } finally {
        clearTimeout(timer);
    }
}
