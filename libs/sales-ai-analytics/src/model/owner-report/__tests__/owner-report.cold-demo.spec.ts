import { buildOwnerReportFacts } from '../owner-report';
import {
    DEFAULT_STYLE,
    OCTOBER,
    call,
    resetCounter,
} from './owner-report.fixture';

/**
 * Правило портала «холодный звонок» (cold_demo, 03.12.2026): у такого
 * разбора потребности не оценивались — признака `needsFound` нет, в лёгкой
 * строке он null. В отчёте собственнику «не оценивалось» не превращается в
 * «нет» и не входит в знаменатели долей: «Выяснил задачи» у менеджера и
 * признак управляемости «выявление потребностей» у отдела, а показ на таком
 * звонке не считается «показом без потребностей».
 */
describe('отчёт собственнику: потребности не оценивались', () => {
    beforeEach(resetCounter);

    const rows = () => [
        call({ day: '2026-10-05' }),
        call({
            day: '2026-10-05',
            style: { ...DEFAULT_STYLE, needsFound: false },
        }),
        // Холодный с правилом: потребности не оценивались, показ был.
        call({
            day: '2026-10-06',
            style: { ...DEFAULT_STYLE, needsFound: null },
        }),
        call({
            day: '2026-10-06',
            style: { ...DEFAULT_STYLE, needsFound: null },
        }),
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
