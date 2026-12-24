import { earliestBuiltAt, isBuiltBefore } from '../lib/digest-built-at.util';
import { ttlForDigestTasks } from '../lib/digest-tasks-bounds.util';
import { secondsToPortalDayEnd } from '../lib/digest-day-end.util';
import { ttlForDigestDay } from '../lib/digest-period.util';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    KPI_DIGEST_CLOSED_DAY_TTL_SECONDS,
    KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
} from '../constants/digest.const';
import { KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS } from '../constants/digest-tasks.const';

describe('earliestBuiltAt («данные на»)', () => {
    it('самое раннее время среди частей; пустые и мусор пропускаются', () => {
        expect(
            earliestBuiltAt([
                '2026-12-22T09:10:00.000Z',
                null,
                undefined,
                'не дата',
                '2026-12-22T08:55:00.000Z',
            ]),
        ).toBe('2026-12-22T08:55:00.000Z');
    });

    it('частей нет — null', () => {
        expect(earliestBuiltAt([null, undefined])).toBeNull();
        expect(earliestBuiltAt([])).toBeNull();
    });
});

describe('isBuiltBefore', () => {
    const since = Date.parse('2026-12-22T09:00:00Z');
    it('нет порога — не устарела; раньше порога — устарела; нечитаемая — устарела', () => {
        expect(isBuiltBefore('2026-12-22T08:00:00Z', undefined)).toBe(false);
        expect(isBuiltBefore('2026-12-22T08:59:59Z', since)).toBe(true);
        expect(isBuiltBefore('2026-12-22T09:00:00Z', since)).toBe(false);
        expect(isBuiltBefore(undefined, since)).toBe(true);
    });
});

describe('TTL готовой копии', () => {
    const tz = ETimeZone.EUROPE_MOSCOW;
    // 12:00 МСК
    const now = new Date('2026-12-22T09:00:00Z');

    it('сегодняшний день портала — до его конца; другой день — null', () => {
        expect(secondsToPortalDayEnd('2026-12-22', now, tz)).toBe(12 * 3600);
        expect(secondsToPortalDayEnd('2026-12-21', now, tz)).toBeNull();
        expect(secondsToPortalDayEnd('2026-12-23', now, tz)).toBeNull();
    });

    it('день определяется по поясу портала, а не сервера', () => {
        // 22:00 UTC 22.12 — у Новосибирска (UTC+7) уже 23.12.
        const late = new Date('2026-12-22T22:00:00Z');
        expect(
            secondsToPortalDayEnd(
                '2026-12-23',
                late,
                ETimeZone.ASIA_NOVOSIBIRSK,
            ),
        ).toBe(19 * 3600);
        expect(
            secondsToPortalDayEnd(
                '2026-12-22',
                late,
                ETimeZone.ASIA_NOVOSIBIRSK,
            ),
        ).toBeNull();
    });

    it('партиция дня: без копии коротко; с копией — до конца дня; закрытый день долго', () => {
        expect(ttlForDigestDay('2026-12-22', now)).toBe(
            KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
        );
        expect(ttlForDigestDay('2026-12-22', now, tz)).toBe(12 * 3600);
        expect(ttlForDigestDay('2026-12-20', now, tz)).toBe(
            KPI_DIGEST_CLOSED_DAY_TTL_SECONDS,
        );
    });

    it('задачи дня: сегодня с копией — до конца дня; обрезанная — коротко; закрытый — долго', () => {
        const d0 = Date.parse('2026-12-21T21:00:00Z');
        const d1 = Date.parse('2026-12-22T21:00:00Z');
        const bounds = { d0, d1, now: now.getTime() };
        expect(ttlForDigestTasks(bounds, false)).toBe(
            KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS,
        );
        expect(ttlForDigestTasks(bounds, false, true)).toBe(12 * 3600);
        expect(ttlForDigestTasks(bounds, true, true)).toBe(
            KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS,
        );
        expect(ttlForDigestTasks({ d0, d1, now: d1 + 1 }, false, true)).toBe(
            KPI_DIGEST_CLOSED_DAY_TTL_SECONDS,
        );
    });
});
