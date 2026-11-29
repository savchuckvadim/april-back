import {
    OWNER_REPORT_PERIOD_REFUSALS,
    preliminaryOwnerReportPeriod,
    resolveOwnerReportPeriod,
} from '../owner-report.preliminary';

const REFUSALS = OWNER_REPORT_PERIOD_REFUSALS;

describe('resolveOwnerReportPeriod: границы предварительного периода', () => {
    it('текущий месяц — с первого числа по вчера, признак «предварительный»', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-11', '2026-11-06'),
        ).toEqual({
            ok: true,
            period: {
                kind: 'month',
                periodKey: '2026-11',
                from: '2026-11-01',
                to: '2026-11-05',
                preliminary: true,
            },
        });
    });

    it('последний день месяца тоже предварительный: по вчера, а не по конец месяца', () => {
        const result = resolveOwnerReportPeriod(
            'month',
            '2026-11',
            '2026-11-30',
        );
        expect(result).toMatchObject({
            ok: true,
            period: { from: '2026-11-01', to: '2026-11-29', preliminary: true },
        });
    });

    it('второе число месяца — предварительный период из одного дня', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-11', '2026-11-02'),
        ).toMatchObject({
            ok: true,
            period: { from: '2026-11-01', to: '2026-11-01', preliminary: true },
        });
    });

    it('первое число месяца — завершённых дней нет, отказ', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-11', '2026-11-01'),
        ).toEqual({ ok: false, reason: REFUSALS.noCompletedDays });
    });

    it('прошлый месяц — закрытый период, как раньше', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-10', '2026-11-06'),
        ).toEqual({
            ok: true,
            period: {
                kind: 'month',
                periodKey: '2026-10',
                from: '2026-10-01',
                to: '2026-10-31',
                preliminary: false,
            },
        });
    });

    it('месяц закрывается с первого числа следующего: 01.12 ноябрь уже закрытый', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-11', '2026-12-01'),
        ).toMatchObject({
            ok: true,
            period: { to: '2026-11-30', preliminary: false },
        });
    });

    it('текущие квартал, полугодие и год — отказ «период не закончился»', () => {
        const open = { ok: false, reason: REFUSALS.open };
        expect(
            resolveOwnerReportPeriod('quarter', '2026-Q4', '2026-11-06'),
        ).toEqual(open);
        expect(
            resolveOwnerReportPeriod('half_year', '2026-H2', '2026-11-06'),
        ).toEqual(open);
        expect(resolveOwnerReportPeriod('year', '2026', '2026-11-06')).toEqual(
            open,
        );
    });

    it('первого числа квартала отказ тот же «период не закончился», а не про завершённые дни', () => {
        expect(
            resolveOwnerReportPeriod('quarter', '2026-Q4', '2026-10-01'),
        ).toEqual({ ok: false, reason: REFUSALS.open });
    });

    it('закрытые квартал, полугодие и год — как раньше', () => {
        expect(
            resolveOwnerReportPeriod('quarter', '2026-Q3', '2026-11-06'),
        ).toMatchObject({ ok: true, period: { to: '2026-09-30' } });
        expect(
            resolveOwnerReportPeriod('half_year', '2026-H1', '2026-11-06'),
        ).toMatchObject({ ok: true, period: { to: '2026-06-30' } });
        expect(
            resolveOwnerReportPeriod('year', '2025', '2026-11-06'),
        ).toMatchObject({
            ok: true,
            period: { from: '2025-01-01', to: '2025-12-31' },
        });
    });

    it('будущий месяц — отказ «период не закончился»', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-12', '2026-11-06'),
        ).toEqual({ ok: false, reason: REFUSALS.open });
        expect(
            resolveOwnerReportPeriod('month', '2027-01', '2026-11-06'),
        ).toEqual({ ok: false, reason: REFUSALS.open });
    });

    it('чужой ключ — отказ по ключу', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-Q4', '2026-11-06'),
        ).toEqual({ ok: false, reason: REFUSALS.invalidKey });
        expect(
            resolveOwnerReportPeriod('quarter', '2026-11', '2026-11-06'),
        ).toEqual({ ok: false, reason: REFUSALS.invalidKey });
    });

    it('без ключа — последний закрытый период вида, не предварительный', () => {
        expect(
            resolveOwnerReportPeriod('month', undefined, '2026-11-06'),
        ).toEqual({
            ok: true,
            period: {
                kind: 'month',
                periodKey: '2026-10',
                from: '2026-10-01',
                to: '2026-10-31',
                preliminary: false,
            },
        });
        expect(
            resolveOwnerReportPeriod('quarter', undefined, '2026-11-06'),
        ).toMatchObject({ ok: true, period: { periodKey: '2026-Q3' } });
    });

    it('граница года: 01.01 — декабрь закрыт, предварительного января нет', () => {
        expect(
            resolveOwnerReportPeriod('month', '2026-12', '2027-01-01'),
        ).toMatchObject({ ok: true, period: { preliminary: false } });
        expect(
            resolveOwnerReportPeriod('month', '2027-01', '2027-01-01'),
        ).toEqual({ ok: false, reason: REFUSALS.noCompletedDays });
    });
});

describe('preliminaryOwnerReportPeriod: что доступно сегодня', () => {
    it('середина месяца — текущий месяц и вчера', () => {
        expect(preliminaryOwnerReportPeriod('2026-11-06')).toEqual({
            periodKey: '2026-11',
            to: '2026-11-05',
        });
    });

    it('последний день месяца — по предпоследний', () => {
        expect(preliminaryOwnerReportPeriod('2026-11-30')).toEqual({
            periodKey: '2026-11',
            to: '2026-11-29',
        });
    });

    it('первое число месяца, в том числе первое января — null', () => {
        expect(preliminaryOwnerReportPeriod('2026-11-01')).toBeNull();
        expect(preliminaryOwnerReportPeriod('2027-01-01')).toBeNull();
    });

    it('второе января — январь по первое', () => {
        expect(preliminaryOwnerReportPeriod('2027-01-02')).toEqual({
            periodKey: '2027-01',
            to: '2027-01-01',
        });
    });

    it('согласован с разбором запроса: ключ и дата «по» те же', () => {
        const available = preliminaryOwnerReportPeriod('2026-11-17');
        const resolved = resolveOwnerReportPeriod(
            'month',
            available?.periodKey,
            '2026-11-17',
        );
        expect(resolved).toMatchObject({
            ok: true,
            period: { periodKey: available?.periodKey, to: available?.to },
        });
    });
});
