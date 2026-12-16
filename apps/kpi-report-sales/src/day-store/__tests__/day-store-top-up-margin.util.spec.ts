import {
    DAY_STORE_TOP_UP_MARGIN_MS,
    DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
    DAY_STORE_TOP_UP_ZONE,
} from '../constants/day-store.const';
import {
    isKnownTimeZone,
    portalTimeZone,
    zoneOffsetMs,
} from '../lib/day-store-clock.util';
import {
    UNKNOWN_APP_USER_ZONE,
    appUserIdOf,
    appUserZoneCacheValue,
    appUserZoneOf,
    topUpMarginOf,
    topUpMarginText,
} from '../lib/day-store-top-up-margin.util';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Момент запроса: 14.12.2026 11:30Z. */
const MOMENT = new Date('2026-12-14T11:30:00Z');
/** Летний момент (Берлин ещё на летнем времени +2 ч). */
const SUMMER = new Date('2026-10-20T12:00:00Z');
const MOSCOW = 'Europe/Moscow';
const UNSET = { zone: DAY_STORE_TOP_UP_ZONE.unset } as const;

describe('часы пояса (day-store-clock.util)', () => {
    it('смещение пояса от UTC: Москва +3 ч, Екатеринбург +5 ч, Калининград +2 ч', () => {
        expect(zoneOffsetMs(MOSCOW, MOMENT)).toBe(3 * HOUR);
        expect(zoneOffsetMs('Asia/Yekaterinburg', MOMENT)).toBe(5 * HOUR);
        expect(zoneOffsetMs('Europe/Kaliningrad', MOMENT)).toBe(2 * HOUR);
    });

    it('неизвестный ICU пояс — RangeError и «не знаком»', () => {
        expect(() => zoneOffsetMs('Mars/Olympus', MOMENT)).toThrow(RangeError);
        expect(isKnownTimeZone('Mars/Olympus')).toBe(false);
        expect(isKnownTimeZone('Asia/Novosibirsk')).toBe(true);
    });

    it('пояс портала — по домену, как у PortalModel; не из карты — Москва', () => {
        expect(portalTimeZone('alfacentr.bitrix24.ru')).toBe(
            'Asia/Novosibirsk',
        );
        expect(portalTimeZone('garantservisvoronezh.bitrix24.ru')).toBe(MOSCOW);
    });
});

describe('пояс пользователя приложения (appUserZoneOf, appUserIdOf)', () => {
    it('TIME_ZONE пусто или null — личный пояс не задан', () => {
        expect(appUserZoneOf({ ID: '1', TIME_ZONE: '' })).toEqual(UNSET);
        expect(appUserZoneOf({ ID: '1', TIME_ZONE: null })).toEqual(UNSET);
    });

    it('TIME_ZONE — знакомое имя IANA: личный пояс', () => {
        expect(appUserZoneOf({ TIME_ZONE: 'Europe/Samara' })).toEqual({
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Europe/Samara',
        });
    });

    it.each([
        ['ответа нет', undefined],
        ['не объект', 'Europe/Moscow'],
        ['поля TIME_ZONE нет', { ID: '1', TIME_ZONE_OFFSET: '10800' }],
        ['не строка', { TIME_ZONE: 3 }],
        ['имя не знакомо ICU', { TIME_ZONE: 'Mars/Olympus' }],
    ])('%s — пояс не известен', (_name, user) => {
        expect(appUserZoneOf(user)).toEqual(UNKNOWN_APP_USER_ZONE);
    });

    it('ID пользователя — строкой; нет или пусто — null', () => {
        expect(appUserIdOf({ ID: '17' })).toBe('17');
        expect(appUserIdOf({ ID: 17 })).toBe('17');
        expect(appUserIdOf({ ID: '' })).toBeNull();
        expect(appUserIdOf({ NAME: 'Приложение' })).toBeNull();
        expect(appUserIdOf(null)).toBeNull();
    });

    it('копия для кэша — { ID, TIME_ZONE }, читается тем же разбором', () => {
        const user = {
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Asia/Irkutsk',
        } as const;
        const userCopy: unknown = JSON.parse(appUserZoneCacheValue('7', user));
        expect(userCopy).toEqual({ ID: '7', TIME_ZONE: 'Asia/Irkutsk' });
        expect(appUserZoneOf(userCopy)).toEqual(user);
        expect(appUserIdOf(userCopy)).toBe('7');
        const unsetCopy: unknown = JSON.parse(
            appUserZoneCacheValue('7', UNSET),
        );
        expect(appUserZoneOf(unsetCopy)).toEqual(UNSET);
    });
});

describe('запас окна правок (topUpMarginOf)', () => {
    it('пустой TIME_ZONE (пояс не задан) — пояс портала, 15 минут (решение владельца 16.12)', () => {
        expect(topUpMarginOf(UNSET, MOSCOW, MOMENT)).toEqual({
            ms: DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
            zone: DAY_STORE_TOP_UP_ZONE.unset,
        });
        expect(DAY_STORE_TOP_UP_MARGIN_MS).toBe(6 * HOUR);
    });

    it('личный пояс, равный поясу портала, — 15 минут', () => {
        expect(
            topUpMarginOf(
                { zone: DAY_STORE_TOP_UP_ZONE.user, timeZone: MOSCOW },
                MOSCOW,
                MOMENT,
            ),
        ).toEqual({
            ms: DAY_STORE_TOP_UP_SAFE_MARGIN_MS,
            zone: DAY_STORE_TOP_UP_ZONE.user,
        });
        expect(DAY_STORE_TOP_UP_SAFE_MARGIN_MS).toBe(15 * MINUTE);
    });

    it('личный пояс +2 ч к поясу портала — 2 ч 15 мин', () => {
        const margin = topUpMarginOf(
            {
                zone: DAY_STORE_TOP_UP_ZONE.user,
                timeZone: 'Asia/Yekaterinburg',
            },
            MOSCOW,
            MOMENT,
        );
        expect(margin).toEqual({
            ms: 2 * HOUR + 15 * MINUTE,
            zone: DAY_STORE_TOP_UP_ZONE.user,
        });
    });

    it('личный пояс западнее портала — по модулю разницы: −1 ч → 1 ч 15 мин', () => {
        const margin = topUpMarginOf(
            {
                zone: DAY_STORE_TOP_UP_ZONE.user,
                timeZone: 'Europe/Kaliningrad',
            },
            MOSCOW,
            MOMENT,
        );
        expect(margin.ms).toBe(HOUR + 15 * MINUTE);
    });

    it('разница — на переданный момент: Берлин летом −1 ч, зимой −2 ч к Москве', () => {
        const berlin = {
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Europe/Berlin',
        } as const;
        expect(topUpMarginOf(berlin, MOSCOW, SUMMER).ms).toBe(
            HOUR + 15 * MINUTE,
        );
        expect(topUpMarginOf(berlin, MOSCOW, MOMENT).ms).toBe(
            2 * HOUR + 15 * MINUTE,
        );
    });

    it('пояс не известен — прежние 6 часов', () => {
        expect(topUpMarginOf(UNKNOWN_APP_USER_ZONE, MOSCOW, MOMENT)).toEqual({
            ms: DAY_STORE_TOP_UP_MARGIN_MS,
            zone: DAY_STORE_TOP_UP_ZONE.unknown,
        });
    });

    it('смещение не посчиталось (пояс не знаком ICU) — 6 часов, «не известен»', () => {
        expect(
            topUpMarginOf(
                { zone: DAY_STORE_TOP_UP_ZONE.user, timeZone: 'Mars/Olympus' },
                MOSCOW,
                MOMENT,
            ),
        ).toEqual({
            ms: DAY_STORE_TOP_UP_MARGIN_MS,
            zone: DAY_STORE_TOP_UP_ZONE.unknown,
        });
    });

    it('строка журнала: «запас окна N мин (пояс: …)»', () => {
        expect(
            topUpMarginText({
                ms: 15 * MINUTE,
                zone: DAY_STORE_TOP_UP_ZONE.user,
            }),
        ).toBe('запас окна 15 мин (пояс: пользователь)');
        expect(
            topUpMarginText({
                ms: 15 * MINUTE,
                zone: DAY_STORE_TOP_UP_ZONE.unset,
            }),
        ).toBe('запас окна 15 мин (пояс: не задан — пояс портала)');
        expect(
            topUpMarginText({
                ms: 6 * HOUR,
                zone: DAY_STORE_TOP_UP_ZONE.unknown,
            }),
        ).toBe('запас окна 360 мин (пояс: не известен)');
    });
});
