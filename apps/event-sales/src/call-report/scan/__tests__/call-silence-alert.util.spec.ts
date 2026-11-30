import { ETimeZone } from '@lib/shared/lib/date';
import type { PortalWorkingHours } from '../../../shared/working-hours/working-hours.model';
import {
    lastCallStartMs,
    portalDayKey,
    silenceMessage,
    silenceSinceLabel,
    silenceWorkingHours,
    silentSince,
    SILENCE_WORK_END_HOUR,
    SILENCE_WORK_START_HOUR,
} from '../call-silence-alert.util';

/** График портала: пн–пт 9:00–18:00, суббота и воскресенье выходные, 1 января — праздник. */
const PORTAL: PortalWorkingHours = {
    startHour: 9,
    endHour: 18,
    weekHolidays: [0, 6],
    yearHolidays: new Set(['1.1']),
    source: 'portal',
};
const WORKING = silenceWorkingHours(PORTAL);
const TZ = ETimeZone.EUROPE_MOSCOW;

/** Момент по Москве: 30.11.2026 — понедельник, 27.11 — пятница, 28.11 — суббота. */
const msk = (iso: string): Date => new Date(`${iso}+03:00`);

const silent = (
    now: string,
    lastCall: string | null,
    hours = 4,
    windowStart = '2026-11-29T00:00:00',
) =>
    silentSince({
        lastCallMs: lastCall === null ? null : msk(lastCall).getTime(),
        windowStartMs: msk(windowStart).getTime(),
        hours,
        now: msk(now),
        working: WORKING,
        timezone: TZ,
    });

describe('silenceWorkingHours', () => {
    it('окно тревоги — с 10:00 до 18:00; дни, праздники и источник — как у портала', () => {
        expect(WORKING).toEqual({
            ...PORTAL,
            startHour: SILENCE_WORK_START_HOUR,
            endHour: SILENCE_WORK_END_HOUR,
        });
        expect([SILENCE_WORK_START_HOUR, SILENCE_WORK_END_HOUR]).toEqual([
            10, 18,
        ]);
    });
});

describe('silentSince: тревога «звонков нет»', () => {
    it('понедельник 15:00, последний звонок в 09:30 — четыре рабочих часа прошло, тишина с 09:30', () => {
        const since = silent('2026-11-30T15:00:00', '2026-11-30T09:30:00');
        expect(since?.toISOString()).toBe(
            msk('2026-11-30T09:30:00').toISOString(),
        );
    });

    it('последний звонок час назад — тишины нет', () => {
        expect(silent('2026-11-30T15:00:00', '2026-11-30T14:00:00')).toBeNull();
    });

    it('считаются РАБОЧИЕ часы: утро понедельника после пятничного звонка — ещё не тишина', () => {
        // 27.11 17:00 → 30.11 11:00: рабочих часов 1 (пт) + 1 (пн) = 2 < 4.
        expect(silent('2026-11-30T11:00:00', '2026-11-27T17:00:00')).toBeNull();
    });

    it('пятничный звонок в полдень — к утру понедельника рабочих часов набралось достаточно', () => {
        expect(
            silent('2026-11-30T11:00:00', '2026-11-27T12:00:00'),
        ).not.toBeNull();
    });

    it('ночью, в выходные и в праздник — тишина без тревоги', () => {
        expect(silent('2026-11-30T22:00:00', '2026-11-27T12:00:00')).toBeNull();
        expect(silent('2026-11-30T09:30:00', '2026-11-27T12:00:00')).toBeNull();
        expect(silent('2026-11-28T14:00:00', '2026-11-26T12:00:00')).toBeNull();
        expect(silent('2026-11-29T14:00:00', '2026-11-26T12:00:00')).toBeNull();
        // 1 января 2027 — праздник по календарю портала (пятница).
        expect(silent('2027-01-01T14:00:00', '2026-12-30T12:00:00')).toBeNull();
    });

    it('граница рабочего окна: ровно 10:00 — уже рабочее время, ровно 18:00 — уже нет', () => {
        expect(
            silent('2026-11-30T10:00:00', '2026-11-26T12:00:00'),
        ).not.toBeNull();
        expect(silent('2026-11-30T18:00:00', '2026-11-26T12:00:00')).toBeNull();
    });

    it('порог 0 — тревога выключена', () => {
        expect(
            silent('2026-11-30T15:00:00', '2026-11-26T12:00:00', 0),
        ).toBeNull();
    });

    it('звонков в выборке нет вовсе — тишина считается от начала окна скана', () => {
        const since = silent(
            '2026-11-30T15:00:00',
            null,
            4,
            '2026-11-29T14:00:00',
        );
        expect(since?.toISOString()).toBe(
            msk('2026-11-29T14:00:00').toISOString(),
        );
    });

    it('порог 24 рабочих часа (три рабочих дня): звонок позавчера днём — ещё не тишина, в пятницу утром — тишина', () => {
        expect(
            silent('2026-12-01T15:00:00', '2026-11-30T15:00:00', 24),
        ).toBeNull();
        expect(
            silent('2026-12-02T15:00:00', '2026-11-27T09:00:00', 24),
        ).not.toBeNull();
    });
});

describe('lastCallStartMs', () => {
    it('самый поздний звонок выборки; нечитаемые даты пропускаются', () => {
        expect(
            lastCallStartMs([
                { CALL_START_DATE: '2026-11-30T09:00:00+03:00' },
                { CALL_START_DATE: 'вчера' },
                { CALL_START_DATE: '2026-11-30T11:30:00+03:00' },
                {},
            ]),
        ).toBe(msk('2026-11-30T11:30:00').getTime());
    });

    it('звонков нет — null', () => {
        expect(lastCallStartMs([])).toBeNull();
        expect(lastCallStartMs([{ CALL_START_DATE: 'вчера' }])).toBeNull();
    });
});

describe('сообщение и ключ суток', () => {
    it('сутки — по времени портала: 23:30 по Москве 30.11 — это 30.11, а в UTC уже 20:30', () => {
        expect(portalDayKey(msk('2026-11-30T23:30:00'), TZ)).toBe('2026-11-30');
        expect(portalDayKey(msk('2026-12-01T00:30:00'), TZ)).toBe('2026-12-01');
    });

    it('«с какого времени»: сегодня — часы и минуты, раньше — с датой', () => {
        const now = msk('2026-11-30T15:00:00');
        expect(silenceSinceLabel(msk('2026-11-30T09:30:00'), now, TZ)).toBe(
            '09:30',
        );
        expect(silenceSinceLabel(msk('2026-11-27T17:05:00'), now, TZ)).toBe(
            '27.11 17:05',
        );
    });

    it('текст сообщения — по заданию владельца', () => {
        expect(silenceMessage('gsr.bitrix24.ru', '09:30')).toBe(
            'На портале gsr.bitrix24.ru с 09:30 нет новых звонков сотрудников отдела продаж — проверьте телефонию и список сотрудников.',
        );
    });
});
