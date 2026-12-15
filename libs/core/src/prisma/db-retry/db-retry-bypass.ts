import { AsyncLocalStorage } from 'node:async_hooks';

const bypass = new AsyncLocalStorage<true>();

export const isDbRetryBypassed = (): boolean => bypass.getStore() === true;

/**
 * Выполнить обращения к базе без повторов — ошибка связи возвращается сразу.
 *
 * Нужно там, где важен ответ «что с базой прямо сейчас», а не результат запроса:
 * проверка готовности узла должна сказать «не готов» за секунду, а не ждать базу.
 *
 * Запрос Prisma стартует в момент await, поэтому await обязан быть внутри run.
 */
export function withoutDbRetry<T>(run: () => Promise<T>): Promise<T> {
    return bypass.run(true, async () => {
        const result = await run();
        return result;
    });
}
