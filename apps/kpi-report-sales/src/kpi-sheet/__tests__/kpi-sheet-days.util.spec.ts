import {
    kpiSheetJobDays,
    kpiSheetLogLine,
    kpiSheetNightlyRange,
} from '../lib/kpi-sheet-days.util';

describe('дни записи в таблицу', () => {
    it('окно ночной записи — N дней по вчера включительно', () => {
        expect(kpiSheetNightlyRange('2026-12-21', 3)).toEqual({
            from: '2026-12-18',
            to: '2026-12-20',
        });
        expect(kpiSheetNightlyRange('2027-01-01', 1)).toEqual({
            from: '2026-12-31',
            to: '2026-12-31',
        });
    });

    it('явные дни — как есть, будущие отбрасываются; без дней — окно ночи', () => {
        const settings = { backfillDays: 2 };
        expect(
            kpiSheetJobDays(
                { from: '2026-12-20', to: '2026-12-23' },
                settings,
                '2026-12-21',
            ),
        ).toEqual(['2026-12-20', '2026-12-21']);
        expect(kpiSheetJobDays({}, settings, '2026-12-21')).toEqual([
            '2026-12-19',
            '2026-12-20',
        ]);
        expect(
            kpiSheetJobDays(
                { from: '2026-12-22', to: '2026-12-23' },
                settings,
                '2026-12-21',
            ),
        ).toEqual([]);
    });

    it('строка журнала: дни, строки, мс, запросы, прокси', () => {
        expect(
            kpiSheetLogLine(
                'alfacentr.bitrix24.ru',
                ['2026-12-18', '2026-12-19', '2026-12-20'],
                1,
                {
                    tabCreated: false,
                    updated: 18,
                    appended: 2,
                    removed: 0,
                    columnsAdded: 1,
                    byDay: new Map(),
                    requests: 4,
                    viaProxy: true,
                    ms: 3200,
                },
            ),
        ).toBe(
            'alfacentr.bitrix24.ru: дни 2026-12-18…2026-12-20 (готово 2, пропущено 1), ' +
                'строк 20 (обновлено 18, дописано 2), новых колонок 1, 3200 мс, ' +
                'запросов к Google 4, через прокси: да',
        );
        expect(kpiSheetLogLine('x', ['2026-12-20'], 1, null)).toContain(
            'на лист ничего не записано',
        );
    });
});
