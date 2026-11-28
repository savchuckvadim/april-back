import { buildChecklists } from '../model/matrix-cell';
import { computePulse, PulseCallRow, type PulseOptions } from '../model/pulse';
import { toPulseRow } from '../model/dated-lite-row';
import { DEFAULT_WORK_CALENDAR } from '../model/workdays.util';
import { datedLiteRow } from './dated-lite-row.fixture';
import { liteRows } from './lite-row.fixture';
import {
    LOST_REPORT,
    REFUSED_REPORT,
    STEP_DATED,
    STEP_NO_DATE,
    STEP_NOT_SET,
} from './next-step-known.fixture';

/**
 * Доля «шаг с датой» в матрице и пульсе при обрыве связи: оборванный разговор
 * без даты шага — «неизвестно», ни в числителе, ни в знаменателе; с датой —
 * считается; обычный разговор без шага — как раньше.
 */

describe('матрица: nextStepDateRatePct при обрыве связи', () => {
    // Меньше 8 звонков доля числом не показывается, поэтому в основе — 8.
    const base = [
        ...liteRows('d', 6, { nextStep: STEP_DATED }),
        ...liteRows('n', 2, { nextStep: STEP_NOT_SET }),
    ];
    const rateOf = (rows: typeof base) => {
        const rate = buildChecklists(rows).nextStepDateRatePct;

        return { value: rate.value, n: rate.n };
    };

    it('обычный звонок без шага остаётся в знаменателе: 6 из 8', () => {
        expect(rateOf(base)).toEqual({ value: 75, n: 8 });
    });

    it('оборванный без шага или без даты доли и знаменателя не меняет', () => {
        const rows = [
            ...base,
            ...liteRows('x', 2, {
                nextStep: STEP_NOT_SET,
                report: LOST_REPORT,
            }),
            ...liteRows('y', 1, {
                nextStep: STEP_NO_DATE,
                report: LOST_REPORT,
            }),
        ];

        expect(rateOf(rows)).toEqual(rateOf(base));
    });

    it('оборванный с шагом и датой считается: 7 из 9', () => {
        const rows = [
            ...base,
            ...liteRows('z', 1, { nextStep: STEP_DATED, report: LOST_REPORT }),
        ];

        expect(rateOf(rows).n).toBe(9);
        expect(rateOf(rows).value).toBeCloseTo((7 / 9) * 100);
    });

    it('другой исход с шагом без даты считается как раньше: 6 из 9', () => {
        const rows = [
            ...base,
            ...liteRows('r', 1, {
                nextStep: STEP_NO_DATE,
                report: REFUSED_REPORT,
            }),
        ];

        expect(rateOf(rows).n).toBe(9);
        expect(rateOf(rows).value).toBeCloseTo((6 / 9) * 100);
    });
});

describe('пульс: доля «шаг с датой» при обрыве связи', () => {
    const END = '2026-09-11';
    const options: PulseOptions = {
        endDate: END,
        calendar: DEFAULT_WORK_CALENDAR,
        managerMinN: 2,
    };
    let seq = 0;
    const row = (patch: Partial<PulseCallRow>): PulseCallRow => {
        seq += 1;

        return {
            transcriptionId: `p${seq}`,
            managerId: 'm1',
            callStartedAt: new Date(`${END}T09:00:00+03:00`),
            durationSec: 600,
            analysisPresent: true,
            nextStep: STEP_DATED,
            riskFlags: [],
            coachingPriority: null,
            ...patch,
        };
    };
    // Меньше 8 разобранных звонков доля числом не показывается — в основе 8.
    const calls = [
        ...Array.from({ length: 6 }, () => row({ nextStep: STEP_DATED })),
        row({ nextStep: STEP_NO_DATE }),
        row({ nextStep: STEP_NO_DATE }),
    ];
    const rateOf = (rows: PulseCallRow[]) => {
        const rate = computePulse(rows, options).nextStepDateRate;

        return { value: rate.value, n: rate.n };
    };

    it('обычный звонок без даты шага — в знаменателе: 6 из 8', () => {
        expect(rateOf(calls).n).toBe(8);
        expect(rateOf(calls).value).toBeCloseTo(6 / 8);
    });

    it('оборванный без шага или без даты — ни в числителе, ни в знаменателе', () => {
        const rows = [
            ...calls,
            row({ nextStep: STEP_NOT_SET, report: LOST_REPORT }),
            row({ nextStep: STEP_NO_DATE, report: LOST_REPORT }),
        ];

        expect(rateOf(rows)).toEqual(rateOf(calls));
        // Разобранных звонков при этом больше — они разобраны.
        expect(computePulse(rows, options).analyzedCalls).toBe(10);
    });

    it('оборванный с шагом и датой считается: 7 из 9', () => {
        const rows = [
            ...calls,
            row({ nextStep: STEP_DATED, report: LOST_REPORT }),
        ];

        expect(rateOf(rows).n).toBe(9);
        expect(rateOf(rows).value).toBeCloseTo(7 / 9);
    });

    it('строка менеджера: доля и «звонки без даты» без оборванных', () => {
        const lost = row({ nextStep: STEP_NO_DATE, report: LOST_REPORT });
        const noDateIds = calls
            .filter(call => call.nextStep === STEP_NO_DATE)
            .map(call => call.transcriptionId);

        const manager = computePulse([...calls, lost], options).byManager[0];

        expect(manager.nextStepDateRate.n).toBe(8);
        expect([...manager.noDateCallIds].sort()).toEqual(
            [...noDateIds].sort(),
        );
        expect(manager.analyzed).toBe(9);
    });

    it('дневной ряд считается по звонкам с известным шагом', () => {
        const rows = [
            ...calls,
            row({ nextStep: STEP_NOT_SET, report: LOST_REPORT }),
        ];

        expect(computePulse(rows, options).daily).toEqual(
            computePulse(calls, options).daily,
        );
    });

    it('день из одних оборванных звонков без шага в ряд не попадает', () => {
        const only = [row({ nextStep: STEP_NOT_SET, report: LOST_REPORT })];

        expect(computePulse(only, options).daily).toEqual([]);
        expect(computePulse(only, options).nextStepDateRate.value).toBeNull();
    });

    it('проекция lite-строки в строку пульса несёт факты отчёта', () => {
        const lite = datedLiteRow({
            transcriptionId: 't1',
            report: LOST_REPORT,
        });

        expect(toPulseRow(lite).report).toBe(LOST_REPORT);
    });
});
