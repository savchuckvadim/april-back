import {
    callsByHour,
    callsTopUpMark,
    shrunkHours,
} from '../lib/call-top-up-window.util';

const DOMAIN = 'april-garant.bitrix24.ru';

describe('окно дочитки телефонии', () => {
    it('floor(курсор − 2 ч) по местному времени, но не раньше начала сегодняшнего дня', () => {
        // 11:30Z = 14:30 МСК − 2 ч = 12:30 → 12:00.
        expect(
            callsTopUpMark(
                DOMAIN,
                new Date('2026-12-14T11:30:00Z'),
                '2026-12-14',
            ),
        ).toEqual({ day: '2026-12-14', hour: 12 });
        // Курсор вчерашний — с 00:00 сегодня.
        expect(
            callsTopUpMark(
                DOMAIN,
                new Date('2026-12-13T19:00:00Z'),
                '2026-12-14',
            ),
        ).toEqual({ day: '2026-12-14', hour: 0 });
    });

    it('уменьшение — только у прошедших часов', () => {
        const read = callsByHour([
            {
                day: '2026-12-14',
                hour: 12,
                userId: 7,
                callsAll: 3,
                calls30: 0,
                calls60: 0,
                calls180: 0,
                calls300: 0,
                calls600: 0,
                secondsIn: 0,
                secondsOut: 0,
                callsAnswered: 0,
                callsIn: 0,
                callsOut: 0,
                secondsAll: 0,
            },
        ]);
        const stored = new Map([
            ['2026-12-14|12', 5],
            ['2026-12-14|14', 9],
        ]);
        // 14:50 МСК: 12:00 прошёл, 14:00 ещё идёт.
        expect(
            shrunkHours(DOMAIN, stored, read, new Date('2026-12-14T11:50:00Z')),
        ).toEqual(['2026-12-14 12:00: 5 → 3']);
    });
});
