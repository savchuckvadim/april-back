import { buildOwnerReportFacts } from '../../owner-report';
import type { OwnerReportPeriod } from '../../owner-report.types';
import { DEFAULT_WORK_CALENDAR } from '../../../workdays.util';
import {
    OCTOBER,
    call,
    resetCounter,
} from '../../__tests__/owner-report.fixture';
import { buildNarrativeUserContent } from '../owner-report.narrative';
import { buildOwnerReportText } from '../owner-report.text';
import {
    OWNER_REPORT_PRELIMINARY_TEXT,
    preliminaryNote,
    preliminaryPeriodLabel,
    withPreliminaryNote,
} from '../owner-report.text.preliminary';

const NOVEMBER_TO_29: OwnerReportPeriod = {
    kind: 'month',
    from: '2026-11-01',
    to: '2026-11-29',
    timeZone: 'Europe/Moscow',
    calendar: DEFAULT_WORK_CALENDAR,
};

const OPTIONS = { managerIds: ['7'], minDurationByType: { default: 60 } };

const NOTE =
    'Месяц не закончен: в отчёте данные по 29.11 включительно. ' +
    'Сравнение идёт с прошлым месяцем целиком, поэтому числа в штуках ниже, чем будут по итогам месяца.';

describe('тексты предварительного отчёта', () => {
    it('подпись периода и примечание — дословно, дата подставляется', () => {
        expect(preliminaryPeriodLabel('2026-11-01', '2026-11-29')).toBe(
            '1–29 ноября 2026, месяц не закончен',
        );
        expect(preliminaryNote('2026-11-29')).toBe(NOTE);
        expect(preliminaryNote('2026-12-05')).toContain(
            'по 05.12 включительно',
        );
    });

    it('примечание идёт первым, база по телефонии — следом; без базы — одно примечание', () => {
        expect(
            withPreliminaryNote('База отчёта по телефонии: x.', '2026-11-29'),
        ).toBe(`${NOTE} База отчёта по телефонии: x.`);
        expect(withPreliminaryNote(null, '2026-11-29')).toBe(NOTE);
    });
});

describe('buildOwnerReportText: предварительный отчёт', () => {
    beforeEach(resetCounter);

    const facts = () =>
        buildOwnerReportFacts(
            [call({ day: '2026-11-05' }), call({ day: '2026-11-12' })],
            NOVEMBER_TO_29,
            {
                ...OPTIONS,
                telephony: { outbound: 40, connected: 12, short: 3 },
            },
        );

    it('заголовок, подпись периода и примечание в шапке', () => {
        const text = buildOwnerReportText(facts(), { preliminary: true });
        expect(text.title).toBe(OWNER_REPORT_PRELIMINARY_TEXT.title);
        expect(text.title).toBe('Предварительный отчёт');
        expect(text.periodLabel).toBe('1–29 ноября 2026, месяц не закончен');
        expect(text.base?.startsWith(NOTE)).toBe(true);
        // База по телефонии остаётся в той же строке после примечания.
        expect(text.base).toContain(
            'База отчёта по телефонии: исходящих вызовов — 40',
        );
    });

    it('телефония не ответила — в шапке одно примечание', () => {
        const noTelephony = buildOwnerReportFacts(
            [call({ day: '2026-11-05' })],
            NOVEMBER_TO_29,
            OPTIONS,
        );
        expect(
            buildOwnerReportText(noTelephony, { preliminary: true }).base,
        ).toBe(NOTE);
    });

    it('подпись периода уходит модели, которая пишет резюме', () => {
        const text = buildOwnerReportText(facts(), { preliminary: true });
        expect(buildNarrativeUserContent(text)).toContain(
            'ПЕРИОД: 1–29 ноября 2026, месяц не закончен',
        );
    });

    it('остальные разделы те же: предварительность меняет только шапку', () => {
        const preliminary = buildOwnerReportText(facts(), {
            preliminary: true,
        });
        const closed = buildOwnerReportText(facts());
        const { title, periodLabel, base, ...restPreliminary } = preliminary;
        const { title: t, periodLabel: p, base: b, ...restClosed } = closed;
        expect([title, periodLabel, base]).not.toEqual([t, p, b]);
        expect(restPreliminary).toEqual(restClosed);
    });
});

describe('buildOwnerReportText: закрытый период — ничего нового в текстах', () => {
    beforeEach(resetCounter);

    const facts = () =>
        buildOwnerReportFacts([call({ day: '2026-10-05' })], OCTOBER, OPTIONS);

    it('заголовок, подпись и шапка прежние', () => {
        const text = buildOwnerReportText(facts());
        expect(text.title).toBe(
            'Управленческий отчёт по отделу продаж за месяц',
        );
        expect(text.periodLabel).toBe('1–31 октября 2026');
        expect(text.base).toBeNull();
        expect(JSON.stringify(text)).not.toContain('не закончен');
    });

    it('preliminary: false даёт тот же текст, что без параметра', () => {
        expect(buildOwnerReportText(facts(), { preliminary: false })).toEqual(
            buildOwnerReportText(facts()),
        );
    });
});
