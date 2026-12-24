/**
 * Как часто сервер сам обновляет готовую копию сегодняшнего дайджеста
 * (настройка kpi-sales `digest_refresh_interval_min`, решение владельца
 * 22.12.2026), минут: 0 — выключено, иначе от 5 до 120; по умолчанию 15.
 */
export const DIGEST_REFRESH_INTERVAL = {
    off: 0,
    default: 15,
    min: 5,
    max: 120,
} as const;

/** Значение настройки → минуты; пусто и мусор — 15, 0 — выключено, остальное в пределах 5–120. */
export const resolveDigestRefreshIntervalMin = (value: unknown): number => {
    const limits = DIGEST_REFRESH_INTERVAL;
    if (value === null || value === undefined || value === '') {
        return limits.default;
    }
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return limits.default;
    if (minutes <= limits.off) return limits.off;
    return Math.min(limits.max, Math.max(limits.min, Math.round(minutes)));
};
