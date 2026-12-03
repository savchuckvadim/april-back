import type { AnalyticsLiteStyle } from '@lib/call-lib/call-report-analytics/types/analytics-lite.types';
import { buildOwnerReportFacts } from '../owner-report';
import {
    DEFAULT_STYLE,
    OCTOBER,
    call,
    resetCounter,
} from './owner-report.fixture';

/**
 * Правило портала «холодный звонок» (cold_demo, 03.12.2026): у разбора, где
 * сработала страховка правила, потребности не оценивались — признака
 * `needsFound` нет, в лёгкой строке он null, а явный признак
 * `needsNotAssessed` — true. В отчёте собственнику «не оценивалось» не
 * превращается в «нет» и не входит в знаменатели долей. Разбор без явного
 * признака (любой портал без правила) считается как на проде: показ — «под
 * потребности» только при needsFound = true.
 */

/** Разбор, где страховка правила сработала: потребности не оценивались. */
const NOT_ASSESSED: AnalyticsLiteStyle = {
    ...DEFAULT_STYLE,
    needsFound: null,
    needsNotAssessed: true,
};

describe('отчёт собственнику: потребности не оценивались', () => {
    beforeEach(resetCounter);

    const rows = () => [
        call({ day: '2026-10-05' }),
        call({
            day: '2026-10-05',
            style: { ...DEFAULT_STYLE, needsFound: false },
        }),
        // Холодный с правилом: потребности не оценивались, показ был.
        call({ day: '2026-10-06', style: NOT_ASSESSED }),
        call({ day: '2026-10-06', style: NOT_ASSESSED }),
    ];

    it('«Выяснил задачи» у менеджера — только по оценённым звонкам', () => {
        const facts = buildOwnerReportFacts(rows(), OCTOBER);

        expect(facts.managers[0]?.needsFound).toMatchObject({
            successes: 1,
            n: 2,
            pct: 50,
        });
    });

    it('признак управляемости «выявление потребностей» — та же база', () => {
        const facts = buildOwnerReportFacts(rows(), OCTOBER);
        const sign = facts.management.signs.find(
            item => item.code === 'needs_discovery',
        );

        expect(sign).toMatchObject({ value: 50, n: 2 });
    });

    it('показ на звонке, где потребности не оценивались, — вне доли «показ под потребности»', () => {
        const facts = buildOwnerReportFacts(rows(), OCTOBER);

        expect(facts.managers[0]?.presentationByNeeds).toMatchObject({
            successes: 1,
            n: 2,
        });
    });
});

describe('отчёт собственнику: разбор без явного признака — как на проде', () => {
    beforeEach(resetCounter);

    /** Один показ с данным `needsFound`; без признака «не оценивалось». */
    const byNeedsOf = (needsFound: boolean | null | 'absent') => {
        const style: Partial<AnalyticsLiteStyle> = { ...DEFAULT_STYLE };
        if (needsFound === 'absent') delete style.needsFound;
        else style.needsFound = needsFound;
        const facts = buildOwnerReportFacts(
            [call({ style: style as AnalyticsLiteStyle })],
            OCTOBER,
        );
        return facts.managers[0]?.presentationByNeeds;
    };

    it.each<[boolean | null | 'absent', number]>([
        [true, 1],
        [false, 0],
        [null, 0],
        ['absent', 0],
    ])(
        'needsFound = %s — показ в знаменателе, «под потребности» %i (прод: needsFound === true)',
        (needsFound, successes) => {
            expect(byNeedsOf(needsFound)).toMatchObject({ successes, n: 1 });
        },
    );
});
