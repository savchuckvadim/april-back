/**
 * Константы ворот готовности хранилища и дочитки по расписанию (решения
 * владельца 22.12.2026): отчёт ждёт идущую дочитку до трёх минут, а не
 * пересчитывает месяц из Битрикса; дочитка записей идёт по расписанию и
 * при открытии приложения.
 */

/**
 * Как долго спрашивающий готов ждать идущую дочитку. `long` выбирает ТОЛЬКО
 * обработчик очереди отчёта (человек ждёт ответа по WS, HTTP-таймаута нет);
 * HTTP-ручки, дайджест и прочие ждут `short` (за 180 с прокси отдаст 504).
 */
export const DAY_STORE_GATE_WAIT = {
    long: 'long',
    short: 'short',
} as const;
export type DayStoreGateWait =
    (typeof DAY_STORE_GATE_WAIT)[keyof typeof DAY_STORE_GATE_WAIT];
export const DAY_STORE_GATE_WAITS: readonly DayStoreGateWait[] =
    Object.values(DAY_STORE_GATE_WAIT);

/**
 * Сколько ждёт идущую дочитку `long` (одна цифра для открытого и закрытого
 * периода). Пересчёт месяца из Битрикса — самый тяжёлый путь, на медленном
 * портале он дольше ожидания дочитки. `short` ждёт, как раньше, 20 с
 * (закрытый день — 90 с): `DAY_STORE_REPORT_TOP_UP_WAIT_MS`.
 */
export const DAY_STORE_GATE_REPORT_WAIT_MS = 180 * 1000;

/** Пауза между повторами ожидания при короткой соседке или свободном замке. */
export const DAY_STORE_GATE_RETRY_PAUSE_MS = 500;

/**
 * Сколько раз повторить ожидание, когда исход «занято», а замок уже свободен
 * (соседка отпустила его до проверки): один-два повтора снимают гонку.
 */
export const DAY_STORE_GATE_RELEASED_RETRIES = 2;

/** Причина в журнале: дочитка не успела за срок ожидания. */
export const gateWaitExpiredReason = (waitMs: number): string =>
    `дочитка идёт дольше ${waitMs / 1000} с — досчитает в фоне`;

/** Дочитка записей по расписанию: крон раз в минуту, имя — один раз на кластер. */
export const DAY_STORE_TOP_UP_CRON = '* * * * *' as const;
export const DAY_STORE_TOP_UP_CRON_NAME = 'kpi-day-store-top-up' as const;

/** Расписание начинается за час до начала рабочего дня портала. */
export const DAY_STORE_TOP_UP_LEAD_MS = 60 * 60 * 1000;

/**
 * Грубое окно расписания по местному времени портала (без Битрикса): вне
 * 05:00–23:00 дочитку не запускаем и календарь не спрашиваем.
 */
export const DAY_STORE_TOP_UP_WINDOW = {
    fromHour: 5,
    toHour: 23,
} as const;

/** Источник вызова календаря из расписания дочитки: фоновый класс. */
export const DAY_STORE_TOP_UP_CALENDAR_CALL_SOURCE =
    'kpi-day-store:top-up-schedule' as const;
