import { isTooFreshCall } from '../call-scan-settle.util';

/** «Сейчас»: 28.11.2026 15:30:00 по Москве. */
const NOW = new Date('2026-11-28T12:30:00.000Z');

/** Звонок, закончившийся `endedMinutesAgo` минут назад и шедший `durationSec` секунд. */
const callEndedAgo = (endedMinutesAgo: number, durationSec: number) => ({
    CALL_START_DATE: new Date(
        NOW.getTime() - endedMinutesAgo * 60_000 - durationSec * 1000,
    ).toISOString(),
    CALL_DURATION: durationSec,
});

describe('isTooFreshCall (выдержка после конца звонка)', () => {
    it('закончился 2 минуты назад при выдержке 10 — слишком свежий', () => {
        expect(isTooFreshCall(callEndedAgo(2, 265), 10, NOW)).toBe(true);
    });

    it('закончился 15 минут назад при выдержке 10 — можно брать', () => {
        expect(isTooFreshCall(callEndedAgo(15, 265), 10, NOW)).toBe(false);
    });

    it('граница: закончился ровно 10 минут назад — уже можно, 9 минут 59 секунд — ещё рано', () => {
        expect(isTooFreshCall(callEndedAgo(10, 120), 10, NOW)).toBe(false);
        const justFresh = callEndedAgo(10, 120);
        justFresh.CALL_DURATION = 121;
        expect(isTooFreshCall(justFresh, 10, NOW)).toBe(true);
    });

    it('считается конец звонка (начало + длительность), а не начало: давно начатый длинный звонок, закончившийся только что, — свежий', () => {
        // Начался 40 минут назад, шёл 38 минут — закончился 2 минуты назад.
        expect(isTooFreshCall(callEndedAgo(2, 38 * 60), 10, NOW)).toBe(true);
    });

    it('выдержка 0 — выключена: даже только что закончившийся звонок берётся', () => {
        expect(isTooFreshCall(callEndedAgo(0, 60), 0, NOW)).toBe(false);
    });

    it('длительность строкой (так отдаёт телефония)', () => {
        const row = callEndedAgo(3, 100);
        expect(
            isTooFreshCall(
                { ...row, CALL_DURATION: String(row.CALL_DURATION) },
                10,
                NOW,
            ),
        ).toBe(true);
    });

    it('нет или не читается начало звонка — не считается свежим (как раньше)', () => {
        expect(isTooFreshCall({ CALL_DURATION: 60 }, 10, NOW)).toBe(false);
        expect(
            isTooFreshCall(
                { CALL_START_DATE: 'вчера', CALL_DURATION: 60 },
                10,
                NOW,
            ),
        ).toBe(false);
    });

    it('нет длительности — судим по началу', () => {
        expect(
            isTooFreshCall(
                {
                    CALL_START_DATE: new Date(
                        NOW.getTime() - 5 * 60_000,
                    ).toISOString(),
                },
                10,
                NOW,
            ),
        ).toBe(true);
    });

    it('время с поясом портала читается верно', () => {
        // 15:25 по Москве при «сейчас» 15:30, звонок на 60 с — конец 15:26.
        expect(
            isTooFreshCall(
                {
                    CALL_START_DATE: '2026-11-28T15:25:00+03:00',
                    CALL_DURATION: 60,
                },
                10,
                NOW,
            ),
        ).toBe(true);
    });
});
