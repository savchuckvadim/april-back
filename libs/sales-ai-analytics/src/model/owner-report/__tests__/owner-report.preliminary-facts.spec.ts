import { buildOwnerReportFacts } from '../owner-report';
import type { OwnerReportPeriod } from '../owner-report.types';
import { DEFAULT_WORK_CALENDAR } from '../../workdays.util';
import { call, resetCounter } from './owner-report.fixture';

/**
 * Предварительный период — месяц по вчера: факты считаются по тем же
 * формулам, но ненаступившие дни в «дни без звонков» не попадают.
 */

const period = (to: string): OwnerReportPeriod => ({
    kind: 'month',
    from: '2026-11-01',
    to,
    timeZone: 'Europe/Moscow',
    calendar: DEFAULT_WORK_CALENDAR,
});

const OPTIONS = { managerIds: ['7'], minDurationByType: { default: 60 } };

describe('отчёт собственнику: предварительный период в фактах', () => {
    beforeEach(resetCounter);

    const rows = () => [
        call({ day: '2026-11-02' }),
        call({ day: '2026-11-10' }),
    ];

    it('рабочие дни без звонков — только дни предварительного периода', () => {
        const facts = buildOwnerReportFacts(
            rows(),
            period('2026-11-13'),
            OPTIONS,
        );
        // Рабочие дни 02–13.11 (10 штук) минус два со звонками.
        expect(facts.coverage.silentWorkdays).toEqual([
            '2026-11-03',
            '2026-11-04',
            '2026-11-05',
            '2026-11-06',
            '2026-11-09',
            '2026-11-11',
            '2026-11-12',
            '2026-11-13',
        ]);
        expect(
            facts.coverage.silentWorkdays.every(day => day <= '2026-11-13'),
        ).toBe(true);
    });

    it('при границе «до конца месяца» ненаступившие дни попали бы в «без звонков» — поэтому граница вчера', () => {
        const wholeMonth = buildOwnerReportFacts(
            rows(),
            period('2026-11-30'),
            OPTIONS,
        );
        expect(wholeMonth.coverage.silentWorkdays).toContain('2026-11-16');
        const preliminary = buildOwnerReportFacts(
            rows(),
            period('2026-11-13'),
            OPTIONS,
        );
        expect(preliminary.coverage.silentWorkdays).not.toContain('2026-11-16');
    });

    it('недели не выходят за дату «по»: последняя неделя неполная и без будущих дней', () => {
        const facts = buildOwnerReportFacts(
            rows(),
            period('2026-11-13'),
            OPTIONS,
        );
        const last = facts.weeks[facts.weeks.length - 1];
        expect(last).toMatchObject({
            from: '2026-11-09',
            to: '2026-11-13',
            partial: true,
        });
        expect(last.silentWorkdays).toEqual([
            '2026-11-09',
            '2026-11-11',
            '2026-11-12',
            '2026-11-13',
        ]);
    });
});
