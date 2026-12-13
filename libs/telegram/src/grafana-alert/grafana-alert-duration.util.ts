const SECONDS_IN_MINUTE = 60;
const SECONDS_IN_HOUR = 3600;

/**
 * Длительность тревоги для сообщения: «~12 с», «~3 мин 5 с», «~2 ч 4 мин».
 * null — если времени нет или оно неверное (у сработавшей тревоги Grafana шлёт
 * endsAt = 0001-01-01, разность отрицательная).
 */
export const formatGrafanaAlertDuration = (
    startsAt?: string,
    endsAt?: string,
): string | null => {
    if (!startsAt || !endsAt) {
        return null;
    }
    const ms = Date.parse(endsAt) - Date.parse(startsAt);
    if (!Number.isFinite(ms) || ms < 0) {
        return null;
    }
    const total = Math.round(ms / 1000);
    if (total < SECONDS_IN_MINUTE) {
        return `~${total} с`;
    }
    if (total < SECONDS_IN_HOUR) {
        return `~${Math.floor(total / SECONDS_IN_MINUTE)} мин ${total % SECONDS_IN_MINUTE} с`;
    }
    const hours = Math.floor(total / SECONDS_IN_HOUR);
    const minutes = Math.floor((total % SECONDS_IN_HOUR) / SECONDS_IN_MINUTE);
    return `~${hours} ч ${minutes} мин`;
};
