import { Counter, Gauge, Histogram } from 'prom-client';
import { getOrCreate } from './bitrix-metrics';

/**
 * Метрики места фона портала (core/lane). Метка domain — как у соседних
 * метрик ядра: механизма ограничения меток в @lib/metrics нет, а порталов
 * у нас десятки, не тысячи.
 *
 * Занятость места: rate(bitrix_background_lane_held_seconds_total[5m]) —
 * доля времени, когда место занято (сумма по всем приложениям не больше 1),
 * bitrix_background_lane_held — держат ли его сейчас.
 */
export const BITRIX_LANE_WAIT_SECONDS = 'bitrix_background_lane_wait_seconds';
export const BITRIX_LANE_PASSED_TOTAL =
    'bitrix_background_lane_passed_without_slot_total';
export const BITRIX_LANE_HELD_SECONDS_TOTAL =
    'bitrix_background_lane_held_seconds_total';
export const BITRIX_LANE_HELD = 'bitrix_background_lane_held';

/** Почему фоновый запрос пошёл без места. */
export const BITRIX_LANE_PASS_REASON = {
    /** Ждал дольше предела. */
    waitLimit: 'wait_limit',
    /** Redis недоступен — очередь не работает. */
    redisUnavailable: 'redis_unavailable',
} as const;

export type BitrixLanePassReason =
    (typeof BITRIX_LANE_PASS_REASON)[keyof typeof BITRIX_LANE_PASS_REASON];

const laneWait = getOrCreate(
    BITRIX_LANE_WAIT_SECONDS,
    () =>
        new Histogram({
            name: BITRIX_LANE_WAIT_SECONDS,
            help: 'Ожидание места фона на портале Битрикса, секунды',
            labelNames: ['domain'],
            buckets: [0.05, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600],
        }),
);

const lanePassed = getOrCreate(
    BITRIX_LANE_PASSED_TOTAL,
    () =>
        new Counter({
            name: BITRIX_LANE_PASSED_TOTAL,
            help: 'Фоновые запросы, ушедшие в Битрикс без места портала',
            labelNames: ['domain', 'reason'],
        }),
);

const laneHeldSeconds = getOrCreate(
    BITRIX_LANE_HELD_SECONDS_TOTAL,
    () =>
        new Counter({
            name: BITRIX_LANE_HELD_SECONDS_TOTAL,
            help: 'Сколько секунд место фона портала было занято',
            labelNames: ['domain'],
        }),
);

const laneHeld = getOrCreate(
    BITRIX_LANE_HELD,
    () =>
        new Gauge({
            name: BITRIX_LANE_HELD,
            help: 'Место фона портала занято этим процессом (0 или 1)',
            labelNames: ['domain'],
        }),
);

/** Сбой метрик не должен ломать запрос в Битрикс. */
const quietly = (work: () => void): void => {
    try {
        work();
    } catch {
        // Метрики — подсобное: молчим.
    }
};

/** Фон дождался места или ушёл без него: сколько ждал. */
export const observeLaneWait = (domain: string, waitedMs: number): void =>
    quietly(() => laneWait.observe({ domain }, waitedMs / 1000));

/** Фон пошёл без места. */
export const countLanePassed = (
    domain: string,
    reason: BitrixLanePassReason,
): void => quietly(() => lanePassed.inc({ domain, reason }));

/** Место занято. */
export const observeLaneTaken = (domain: string): void =>
    quietly(() => laneHeld.inc({ domain }));

/** Место освобождено после `heldMs`. */
export const observeLaneReleased = (domain: string, heldMs: number): void =>
    quietly(() => {
        laneHeld.dec({ domain });
        laneHeldSeconds.inc({ domain }, Math.max(0, heldMs) / 1000);
    });
