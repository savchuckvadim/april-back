/**
 * Константы ворот готовности хранилища и дочитки по расписанию (решения
 * владельца 22.12.2026): отчёт ждёт идущую дочитку до трёх минут, а не
 * пересчитывает месяц из Битрикса; дочитка записей идёт по расписанию и
 * при открытии приложения.
 */

/** Кто спрашивает хранилище: отчёт (месяц, звонки отчёта) или дайджест (звонки дня). */
export const DAY_STORE_GATE_ASKER = {
    report: 'report',
    digest: 'digest',
} as const;
export type DayStoreGateAsker =
    (typeof DAY_STORE_GATE_ASKER)[keyof typeof DAY_STORE_GATE_ASKER];
export const DAY_STORE_GATE_ASKERS: readonly DayStoreGateAsker[] =
    Object.values(DAY_STORE_GATE_ASKER);

/**
 * Сколько отчёт ждёт идущую дочитку (одна цифра для открытого и закрытого
 * периода). Пересчёт месяца из Битрикса — самый тяжёлый путь, на медленном
 * портале он дольше ожидания дочитки. Дайджест ждёт, как раньше, 20 с
 * (закрытый день — 90 с): `DAY_STORE_REPORT_TOP_UP_WAIT_MS`.
 */
export const DAY_STORE_GATE_REPORT_WAIT_MS = 180 * 1000;

/** Причина в журнале: дочитка не успела за срок ожидания. */
export const gateWaitExpiredReason = (waitMs: number): string =>
    `дочитка идёт дольше ${waitMs / 1000} с — досчитает в фоне`;

/** Дочитка записей по расписанию: крон раз в минуту, имя — один раз на кластер. */
export const DAY_STORE_TOP_UP_CRON = '* * * * *' as const;
export const DAY_STORE_TOP_UP_CRON_NAME = 'kpi-day-store-top-up' as const;

/** Расписание начинается за час до начала рабочего дня портала. */
export const DAY_STORE_TOP_UP_LEAD_MS = 60 * 60 * 1000;
