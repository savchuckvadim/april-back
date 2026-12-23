import type { BitrixRateLimitOverrides } from '../rate-limit/bitrix-rate-limiter.config';

/**
 * Место фона на портале (план 22.12.2026, шаг 8; решение владельца 22.12:
 * «фон ходит строго по одному и уступает, запрос человека идёт сразу»).
 *
 * Правило проекта — к одному Битриксу параллельно не ходим. Ограничитель
 * запросов считает только их число, а не тяжесть, и 22.12 на Воронеж разом
 * шли дайджест, дочитка, задачи отчёта и пересчёт месяца. Теперь тяжёлый
 * фоновый запрос (пачка, список) идёт к порталу, только заняв единственное
 * место портала, и только когда у портала нет тяжёлых запросов человека в
 * полёте. Место общее для всех наших приложений — оно в Redis.
 *
 * Лёгкие одиночные get/update (карточки event-sales, конструктор) мимо:
 * они короткие и почти всегда интерактивные.
 */

/** Тяжёлые методы целиком (не по окончанию имени). */
export const HEAVY_BITRIX_METHODS = [
    'batch',
    'lists.element.get',
    'tasks.task.list',
    'tasks.task.history.list',
    'voximplant.statistic.get',
] as const;

/**
 * Окончания имён тяжёлых методов: любые списки (`crm.item.list`,
 * `crm.activity.list`, `rpa.item.list`, `task.checklistitem.getlist`,
 * `disk.storage.getList`). Сравнение — без учёта регистра.
 */
export const HEAVY_BITRIX_METHOD_SUFFIXES = ['.list', '.getlist'] as const;

const HEAVY_METHOD_SET: ReadonlySet<string> = new Set(HEAVY_BITRIX_METHODS);

/** Тяжёлый ли метод: пачка, список, выгрузка статистики. */
export const isHeavyBitrixMethod = (method: string): boolean => {
    const name = method.trim().toLowerCase();
    return (
        HEAVY_METHOD_SET.has(name) ||
        HEAVY_BITRIX_METHOD_SUFFIXES.some(suffix => name.endsWith(suffix))
    );
};

/**
 * Нужно ли вызову место портала: портал включил очередь фона в своих
 * настройках (по умолчанию выключено) и метод тяжёлый. Нет — ядро ведёт
 * себя как раньше, без обращений к Redis.
 */
export const usesBitrixPortalLane = (
    method: string,
    overrides: BitrixRateLimitOverrides | undefined,
): boolean =>
    overrides?.backgroundLaneEnabled === true && isHeavyBitrixMethod(method);

/** Сколько фон ждёт место портала, потом идёт без места (как ограничитель). */
export const BITRIX_LANE_MAX_WAIT_MS = 600_000;

/** Шаг опроса ждущего фона. */
export const BITRIX_LANE_POLL_MS = 250;

/** Случайная добавка к шагу: ждущие не просыпаются в одну миллисекунду. */
export const BITRIX_LANE_POLL_JITTER_MS = 100;

/** Запас аренды сверх таймаута попытки. */
export const BITRIX_LANE_LEASE_MARGIN_MS = 5_000;

/**
 * Самая длинная аренда места. Меньше таймаута фоновой попытки (300 с):
 * зависший запрос не держит портал пять минут, а упавший процесс — дольше
 * двух. Пачки Воронежа идут 6–13 с, редко до минуты.
 */
export const BITRIX_LANE_MAX_LEASE_MS = 120_000;

/**
 * Ждущий без опроса дольше — считается ушедшим (процесс упал посреди
 * ожидания) и вычёркивается из очереди: голова не застревает.
 */
export const BITRIX_LANE_WAITER_TTL_MS = 10_000;

/** Ключи очереди живут дольше самого долгого ожидания. */
export const BITRIX_LANE_KEY_TTL_MS = 900_000;

/**
 * Срок аренды места (и отметки «человек в полёте»): таймаут попытки и
 * запас, но не больше {@link BITRIX_LANE_MAX_LEASE_MS}.
 */
export const bitrixLaneLeaseMs = (timeoutMs: number): number => {
    const safeTimeout =
        Number.isFinite(timeoutMs) && timeoutMs > 0
            ? timeoutMs
            : BITRIX_LANE_MAX_LEASE_MS;
    return Math.min(
        Math.round(safeTimeout) + BITRIX_LANE_LEASE_MARGIN_MS,
        BITRIX_LANE_MAX_LEASE_MS,
    );
};

/** Ключи Redis одного портала. */
export interface BitrixLaneKeys {
    /** Место портала: токен держателя с арендой. */
    slot: string;
    /** Тяжёлые запросы человека в полёте: токен → срок отметки. */
    interactive: string;
    /** Ждущий фон по порядку прихода: токен → номер. */
    queue: string;
    /** Живость ждущих: токен → срок без опроса. */
    alive: string;
    /** Счётчик номеров прихода (FIFO не зависит от часов процессов). */
    seq: string;
}

export const bitrixLaneKeys = (domain: string): BitrixLaneKeys => {
    const prefix = `bitrix:lane:${domain}`;
    return {
        slot: `${prefix}:slot`,
        interactive: `${prefix}:interactive`,
        queue: `${prefix}:queue`,
        alive: `${prefix}:alive`,
        seq: `${prefix}:seq`,
    };
};
