/**
 * Запас окна правок дочитки по поясу пользователя приложения: Битрикс
 * понимает фильтр TIMESTAMP_X в его личном поясе. Личный пояс задан —
 * запас по разнице с поясом портала; не задан — пояс портала (решение
 * владельца 16.12), 15 минут; не известен (сбой) — прежние 6 часов. Чистые
 * функции.
 */
import {
    DAY_STORE_TOP_UP_MARGIN_MS,
    DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
    DAY_STORE_TOP_UP_ZONE,
    DAY_STORE_TOP_UP_ZONE_TITLES,
    type DayStoreTopUpZone,
} from '../constants/day-store.const';
import { isKnownTimeZone, zoneOffsetMs } from './day-store-clock.util';

const MINUTE_MS = 60 * 1000;

/** Поля ответа `user.current`: ID пользователя и личный пояс (имя IANA). */
const USER_ID_FIELD = 'ID' as const;
const USER_TIME_ZONE_FIELD = 'TIME_ZONE' as const;

/** Пояс пользователя приложения: личный (IANA), не задан или не известен. */
export type DayStoreAppUserZone =
    | { zone: typeof DAY_STORE_TOP_UP_ZONE.user; timeZone: string }
    | { zone: typeof DAY_STORE_TOP_UP_ZONE.unset }
    | { zone: typeof DAY_STORE_TOP_UP_ZONE.unknown };

/** Пояс, который можно хранить в кэше: личный или «не задан». */
export type DayStoreKnownAppUserZone = Exclude<
    DayStoreAppUserZone,
    { zone: typeof DAY_STORE_TOP_UP_ZONE.unknown }
>;

/** Пояс не известен: сбой, нет поля, имя не знакомо ICU. */
export const UNKNOWN_APP_USER_ZONE: DayStoreAppUserZone = {
    zone: DAY_STORE_TOP_UP_ZONE.unknown,
};

/** Запас окна правок, мс, и чей пояс его задал. */
export interface DayStoreTopUpMargin {
    ms: number;
    zone: DayStoreTopUpZone;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/**
 * Пояс из пользователя `user.current` (или его копии в кэше): TIME_ZONE
 * пусто или null — личный пояс не задан; имя, знакомое ICU, — личный пояс;
 * поля нет, не строка, имя не знакомо — не известен.
 */
export function appUserZoneOf(user: unknown): DayStoreAppUserZone {
    if (!isRecord(user) || !(USER_TIME_ZONE_FIELD in user)) {
        return UNKNOWN_APP_USER_ZONE;
    }
    const timeZone = user[USER_TIME_ZONE_FIELD];
    if (timeZone === null || timeZone === '') {
        return { zone: DAY_STORE_TOP_UP_ZONE.unset };
    }
    if (typeof timeZone === 'string' && isKnownTimeZone(timeZone)) {
        return { zone: DAY_STORE_TOP_UP_ZONE.user, timeZone };
    }
    return UNKNOWN_APP_USER_ZONE;
}

/** ID пользователя из ответа `user.current` (строкой); нет или пусто — null. */
export function appUserIdOf(user: unknown): string | null {
    if (!isRecord(user)) return null;
    const id = user[USER_ID_FIELD];
    if (typeof id === 'number' && Number.isFinite(id)) return String(id);
    return typeof id === 'string' && id !== '' ? id : null;
}

/**
 * Копия пояса для кэша — в той же форме, что ответ `user.current`
 * (`{ ID, TIME_ZONE }`): читается тем же разбором.
 */
export function appUserZoneCacheValue(
    userId: string,
    known: DayStoreKnownAppUserZone,
): string {
    const timeZone =
        known.zone === DAY_STORE_TOP_UP_ZONE.user ? known.timeZone : '';
    return JSON.stringify({
        [USER_ID_FIELD]: userId,
        [USER_TIME_ZONE_FIELD]: timeZone,
    });
}

/**
 * Запас окна правок: личный пояс задан — |смещение пользователя −
 * смещение портала| на момент запроса `now` + 15 минут; пояс не задан —
 * считаем пояс портала (решение владельца 16.12: у учётки вебхука без
 * личного пояса — пояс портала), 15 минут; не известен (сбой, нет поля) или
 * смещение не посчиталось — 6 часов.
 */
export function topUpMarginOf(
    userZone: DayStoreAppUserZone,
    portalTimeZone: string,
    now: Date,
): DayStoreTopUpMargin {
    if (userZone.zone === DAY_STORE_TOP_UP_ZONE.unset) {
        return {
            ms: DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
            zone: DAY_STORE_TOP_UP_ZONE.unset,
        };
    }
    if (userZone.zone === DAY_STORE_TOP_UP_ZONE.user) {
        try {
            const shift = Math.abs(
                zoneOffsetMs(userZone.timeZone, now) -
                    zoneOffsetMs(portalTimeZone, now),
            );
            return {
                ms: shift + DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
                zone: DAY_STORE_TOP_UP_ZONE.user,
            };
        } catch {
            return {
                ms: DAY_STORE_TOP_UP_MARGIN_MS,
                zone: DAY_STORE_TOP_UP_ZONE.unknown,
            };
        }
    }
    return { ms: DAY_STORE_TOP_UP_MARGIN_MS, zone: userZone.zone };
}

/** «запас окна N мин (пояс: пользователь|не задан|не известен)». */
export function topUpMarginText(margin: DayStoreTopUpMargin): string {
    return (
        `запас окна ${Math.round(margin.ms / MINUTE_MS)} мин ` +
        `(пояс: ${DAY_STORE_TOP_UP_ZONE_TITLES[margin.zone]})`
    );
}
