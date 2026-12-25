import { REDIS_LOCK_MAX_LIFE_MS } from '@lib/core/redis/redis-lock';

/** Пространство app-cache для операций sales-хуков. */
export const SALES_HOOK_CACHE_APP = 'event-sales-hooks';

/** TTL статуса операции: час — хватает и на поллинг фрейма, и на разбор. */
export const SALES_HOOK_STATUS_TTL_SECONDS = 60 * 60;

/** TTL alias-ключа схлопывания двойного клика без operationId. */
export const SALES_HOOK_ALIAS_TTL_SECONDS = 120;

/** TTL маркера «этот элемент уже принят» (повтор робота вне окна тишины). */
export const SALES_HOOK_DEDUPE_TTL_SECONDS = 300;

/**
 * Сколько помним операцию ради вопроса «не выполняется ли такая же до сих
 * пор». Дольше окна повтора: операция может ждать сброса лимита времени
 * метода Битрикса до 10 минут.
 */
export const SALES_HOOK_UNFINISHED_TTL_SECONDS = 15 * 60;

/**
 * Срок Redis-замка взаимного исключения (кнопка × робот по одной сущности)
 * без продления: столько он живёт после падения процесса. Живая операция его
 * продлевает (redis-lock.ts).
 */
export const SALES_HOOK_LOCK_TTL_MS = 120_000;

/** Сущность занята — операция возвращается в очередь с этой задержкой. */
export const SALES_HOOK_LOCK_RETRY_DELAY_MS = 5_000;

/**
 * Потолок перекладок: дольше, чем может прожить чужой замок. Меньше нельзя —
 * действие, дождавшееся бы очереди, было бы потеряно.
 */
export const SALES_HOOK_MAX_LOCK_RETRIES = Math.ceil(
    (REDIS_LOCK_MAX_LIFE_MS + 2 * SALES_HOOK_LOCK_TTL_MS) /
        SALES_HOOK_LOCK_RETRY_DELAY_MS,
);

/** removeOnFail: false — упавшие операции остаются видимыми в Bull. */
export const SALES_HOOK_JOB_OPTIONS = {
    removeOnComplete: true,
    removeOnFail: false,
} as const;

/**
 * WS-события — одна пара на всю семью хуков; payload = SalesHookOperationDto,
 * фронт различает хуки по полю `hook`.
 */
export const SALES_HOOK_WS_EVENTS = {
    DONE: 'sales-hook:done',
    ERROR: 'sales-hook:error',
} as const;

/** Ошибка операции, не дождавшейся своей сущности (видит менеджер). */
export const SALES_HOOK_BUSY_ERROR =
    'По этой карточке всё ещё выполняется предыдущее действие — повторите позже';
