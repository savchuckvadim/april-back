import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
} from '../../constants/plan-indicators.const';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    journalEntriesOf,
    journalNormDrafts,
    parseJournalRecord,
    periodChangeJournalItems,
    type PlanJournalDated,
} from '../domain/plan-journal.util';
import { mirrorWrites } from '../domain/plan-mirror.util';

const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const SAVED_AT = '2026-11-20T09:00:00.000Z';
const INT_MAX = 2_147_483_647;

const CALENDAR = {
    weekHolidays: [0, 6],
    yearHolidays: new Set(['1.1', '4.11']),
};

const norm = (overrides: Partial<PlanNormRecord>): PlanNormRecord => ({
    id: 'n',
    userId: 25,
    code: CALLS,
    unit: 'month',
    value: 100,
    validFrom: '2000-01-01',
    createdAt: Date.parse('2026-01-01T00:00:00.000Z'),
    createdBy: null,
    ...overrides,
});

const dated = (
    entries: PlanJournalDated['record']['entries'],
    savedAt = SAVED_AT,
    savedDay = '2026-11-20',
): PlanJournalDated => ({
    record: { savedAt, savedBy: 447, entries },
    savedDay,
});

/** Нормы из журнала → записи расчёта. */
const asRecords = (
    drafts: ReturnType<typeof journalNormDrafts>,
): PlanNormRecord[] =>
    drafts.map((draft, index) => ({
        ...draft,
        id: `j-${index}`,
        createdAt: draft.createdAt ?? 0,
    }));

const planOf = (norms: PlanNormRecord[], from: string, to: string) =>
    calcPlanPeriod({
        userIds: [25],
        codes: [CALLS],
        from,
        to,
        data: { norms, days: [], overrides: [] },
        calendar: CALENDAR,
    }).users[0].values[0].plan;

describe('журнал сохранений старым окном → личные нормы', () => {
    it('записи из запроса: последнее значение по сотруднику и показателю, период — из конфига на момент сохранения', () => {
        expect(
            journalEntriesOf(
                [
                    { userId: 25, code: CALLS, value: 10 },
                    { userId: 25, code: CALLS, value: 12 },
                    { userId: 31, code: SALES },
                ],
                [{ code: CALLS, periodType: PLAN_PERIOD_TYPE.quarter }],
            ),
        ).toEqual([
            {
                userId: 25,
                code: CALLS,
                value: 12,
                periodType: PLAN_PERIOD_TYPE.quarter,
            },
            {
                userId: 31,
                code: SALES,
                value: null,
                periodType: PLAN_PERIOD_TYPE.month,
            },
        ]);
    });

    it('срок — период на момент сохранения, начало — начало этого периода, пусто → 0, момент создания — момент сохранения', () => {
        const drafts = journalNormDrafts(
            [
                dated([
                    {
                        userId: 25,
                        code: CALLS,
                        value: 120,
                        periodType: PLAN_PERIOD_TYPE.quarter,
                    },
                    {
                        userId: 25,
                        code: SALES,
                        value: null,
                        periodType: PLAN_PERIOD_TYPE.month,
                    },
                    {
                        userId: 31,
                        code: CALLS,
                        value: 1200,
                        periodType: PLAN_PERIOD_TYPE.year,
                    },
                ]),
            ],
            [],
        );

        expect(drafts).toEqual([
            {
                userId: 25,
                code: CALLS,
                unit: 'quarter',
                value: 120,
                validFrom: '2026-10-01',
                createdBy: 447,
                createdAt: Date.parse(SAVED_AT),
            },
            {
                userId: 25,
                code: SALES,
                unit: 'month',
                value: 0,
                validFrom: '2026-11-01',
                createdBy: 447,
                createdAt: Date.parse(SAVED_AT),
            },
            {
                userId: 31,
                code: CALLS,
                unit: 'year',
                value: 1200,
                validFrom: '2026-01-01',
                createdBy: 447,
                createdAt: Date.parse(SAVED_AT),
            },
        ]);
    });

    it('повтор: на дату уже действует норма с тем же сроком и значением — не создаётся (из базы и из этого же журнала)', () => {
        const entry = {
            userId: 25,
            code: CALLS,
            value: 100,
            periodType: PLAN_PERIOD_TYPE.month,
        };
        // Перенесённая личная «действует всегда» 100 в месяц — то же самое.
        expect(journalNormDrafts([dated([entry])], [norm({})])).toEqual([]);
        // Два одинаковых сохранения подряд — одна норма.
        expect(
            journalNormDrafts(
                [
                    dated([{ ...entry, value: 90 }]),
                    dated([{ ...entry, value: 90 }]),
                ],
                [norm({})],
            ),
        ).toHaveLength(1);
        // Общая норма с тем же сроком и значением действует — личная не нужна.
        expect(
            journalNormDrafts(
                [dated([entry])],
                [norm({ userId: null, validFrom: '2026-01-01' })],
            ),
        ).toEqual([]);
        // Тот же размер, но другой срок — новая норма.
        expect(
            journalNormDrafts(
                [dated([{ ...entry, periodType: PLAN_PERIOD_TYPE.quarter }])],
                [norm({})],
            ),
        ).toHaveLength(1);
    });

    it('норма руководителя, созданная позже сохранения с той же датой начала, не откатывается', () => {
        const manager = norm({
            id: 'manager',
            value: 50,
            validFrom: '2026-11-01',
            createdAt: Date.parse('2026-11-25T10:00:00.000Z'),
            createdBy: 9,
        });
        const drafts = journalNormDrafts(
            [
                dated([
                    {
                        userId: 25,
                        code: CALLS,
                        value: 30,
                        periodType: PLAN_PERIOD_TYPE.month,
                    },
                ]),
            ],
            [norm({}), manager],
        );
        const norms = [norm({}), manager, ...asRecords(drafts)];

        // Ноябрь (полный месяц, только нормы) — по норме руководителя.
        expect(planOf(norms, '2026-11-01', '2026-11-30')).toBe(50);
    });

    it('сохранение позже нормы руководителя — действует сохранение (последнее явное решение)', () => {
        const manager = norm({
            id: 'manager',
            value: 50,
            validFrom: '2026-11-01',
            createdAt: Date.parse('2026-11-05T10:00:00.000Z'),
        });
        const drafts = journalNormDrafts(
            [
                dated([
                    {
                        userId: 25,
                        code: CALLS,
                        value: 30,
                        periodType: PLAN_PERIOD_TYPE.month,
                    },
                ]),
            ],
            [norm({}), manager],
        );

        expect(
            planOf(
                [norm({}), manager, ...asRecords(drafts)],
                '2026-11-01',
                '2026-11-30',
            ),
        ).toBe(30);
        // История до начала периода сохранения не меняется.
        expect(
            planOf(
                [norm({}), manager, ...asRecords(drafts)],
                '2026-10-01',
                '2026-10-31',
            ),
        ).toBe(100);
    });

    it('разбор строки журнала: строка битая — null; битые записи (чужой код, сотрудник или значение вне integer-поля, отрицательное) — отброшены, остальные остаются', () => {
        const good = {
            userId: 25,
            code: CALLS,
            value: null,
            periodType: PLAN_PERIOD_TYPE.month,
        };
        const raw = {
            version: 1,
            savedAt: SAVED_AT,
            savedBy: 447,
            entries: [good],
        };
        expect(parseJournalRecord(raw)).toEqual({
            record: { savedAt: SAVED_AT, savedBy: 447, entries: [good] },
            dropped: 0,
        });
        expect(parseJournalRecord({ ...raw, savedAt: 'вчера' })).toBeNull();
        expect(parseJournalRecord({ ...raw, entries: 'нет' })).toBeNull();
        expect(parseJournalRecord(null)).toBeNull();

        const parsed = parseJournalRecord({
            ...raw,
            savedBy: INT_MAX + 1,
            entries: [
                good,
                { ...good, code: 'nope' },
                { ...good, value: -1 },
                { ...good, value: INT_MAX + 1 },
                { ...good, userId: INT_MAX + 1 },
                { ...good, userId: 31, value: INT_MAX },
            ],
        });
        expect(parsed?.dropped).toBe(4);
        expect(parsed?.record.savedBy).toBeNull();
        expect(parsed?.record.entries).toEqual([
            good,
            { ...good, userId: 31, value: INT_MAX },
        ]);
    });
});

describe('сохранение старым окном — «последнее явное решение»', () => {
    const DEC_SAVED_AT = '2026-12-10T09:00:00.000Z';
    const legacy = norm({ id: 'legacy', value: 100 });
    const save30 = (savedAt = DEC_SAVED_AT, savedDay = '2026-12-10') =>
        dated(
            [
                {
                    userId: 25,
                    code: CALLS,
                    value: 30,
                    periodType: PLAN_PERIOD_TYPE.month,
                },
            ],
            savedAt,
            savedDay,
        );
    const only = (value: number, validFrom = '2000-01-01') => [
        norm({ id: 'only', value, validFrom }),
    ];

    it('норма руководителя с 05.12, сохранение старым окном 10.12 → сохранение действует с 05.12, 01–04.12 — прежняя норма', () => {
        const manager = norm({
            id: 'manager',
            value: 50,
            validFrom: '2026-12-05',
            createdAt: Date.parse('2026-12-05T08:00:00.000Z'),
        });
        const drafts = journalNormDrafts([save30()], [legacy, manager]);
        const norms = [legacy, manager, ...asRecords(drafts)];

        expect(drafts).toEqual([
            expect.objectContaining({ validFrom: '2026-12-05', value: 30 }),
        ]);
        expect(planOf(norms, '2026-12-01', '2026-12-04')).toBe(
            planOf(only(100), '2026-12-01', '2026-12-04'),
        );
        expect(planOf(norms, '2026-12-05', '2026-12-31')).toBe(
            planOf(only(30), '2026-12-05', '2026-12-31'),
        );
    });

    it('норма руководителя создана ПОСЛЕ сохранения (журнал применён позже) → действует норма руководителя', () => {
        const manager = norm({
            id: 'manager',
            value: 50,
            validFrom: '2026-12-05',
            createdAt: Date.parse('2026-12-12T08:00:00.000Z'),
        });
        const drafts = journalNormDrafts([save30()], [legacy, manager]);
        const norms = [legacy, manager, ...asRecords(drafts)];

        expect(planOf(norms, '2026-12-05', '2026-12-31')).toBe(
            planOf(only(50), '2026-12-05', '2026-12-31'),
        );
    });

    it('будущая норма (с 01.01 следующего года) не перекрывается: сохранение действует с начала своего периода', () => {
        const future = norm({
            id: 'future',
            value: 70,
            validFrom: '2027-01-01',
            createdAt: Date.parse('2026-12-01T08:00:00.000Z'),
        });
        const drafts = journalNormDrafts([save30()], [legacy, future]);
        const norms = [legacy, future, ...asRecords(drafts)];

        expect(drafts).toEqual([
            expect.objectContaining({ validFrom: '2026-12-01' }),
        ]);
        expect(planOf(norms, '2027-01-01', '2027-01-31')).toBe(
            planOf(only(70), '2027-01-01', '2027-01-31'),
        );
        expect(planOf(norms, '2026-12-01', '2026-12-31')).toBe(30);
    });

    it('строка ждала замок, за это время руководитель добавил норму — итог как при немедленном применении (дата начала и дубль — только по нормам до сохранения)', () => {
        const immediate = journalNormDrafts([save30()], [legacy]);
        // Новая дата начала внутри окна, созданная после сохранения.
        const laterStart = norm({
            id: 'manager-later',
            value: 50,
            validFrom: '2026-12-05',
            createdAt: Date.parse('2026-12-12T08:00:00.000Z'),
        });
        // То же значение и срок с начала месяца, созданная после сохранения.
        const laterSame = norm({
            id: 'manager-same',
            value: 30,
            validFrom: '2026-12-01',
            createdAt: Date.parse('2026-12-12T08:00:00.000Z'),
        });

        expect(immediate).toEqual([
            expect.objectContaining({ validFrom: '2026-12-01', value: 30 }),
        ]);
        expect(journalNormDrafts([save30()], [legacy, laterStart])).toEqual(
            immediate,
        );
        expect(journalNormDrafts([save30()], [legacy, laterSame])).toEqual(
            immediate,
        );
        // План после применения — тот же, что при немедленном применении.
        const delayed = journalNormDrafts([save30()], [legacy, laterStart]);
        expect(
            planOf(
                [legacy, laterStart, ...asRecords(delayed)],
                '2026-12-01',
                '2026-12-31',
            ),
        ).toBe(
            planOf(
                [legacy, laterStart, ...asRecords(immediate)],
                '2026-12-01',
                '2026-12-31',
            ),
        );
    });

    it('норма позже дня сохранения в том же месяце в окно не попадает: с неё действует она', () => {
        const later = norm({
            id: 'later',
            value: 60,
            validFrom: '2026-12-20',
            createdAt: Date.parse('2026-12-01T08:00:00.000Z'),
        });
        const drafts = journalNormDrafts([save30()], [legacy, later]);
        const norms = [legacy, later, ...asRecords(drafts)];

        expect(drafts[0].validFrom).toBe('2026-12-01');
        expect(planOf(norms, '2026-12-20', '2026-12-31')).toBe(
            planOf(only(60), '2026-12-20', '2026-12-31'),
        );
    });
});

describe('смена периода задания плана при выключенной настройке', () => {
    it('месяц 30 → квартал при off → повторное включение: в поле остаётся 30, план декабря ≈ 10', () => {
        const legacy = norm({ id: 'legacy', value: 30 });
        // Поля ростера: у 25 — 30, у 31 — пусто (нормы 0 не появится).
        const items = periodChangeJournalItems(
            [
                { userId: 25, values: [{ code: CALLS, value: 30 }] },
                { userId: 31, values: [{ code: CALLS, value: null }] },
            ],
            [CALLS],
        );
        expect(items).toEqual([{ userId: 25, code: CALLS, value: 30 }]);
        const entries = journalEntriesOf(items, [
            { code: CALLS, periodType: PLAN_PERIOD_TYPE.quarter },
        ]);
        const drafts = journalNormDrafts(
            [dated(entries, '2026-12-15T09:00:00.000Z', '2026-12-15')],
            [legacy],
        );
        expect(drafts).toEqual([
            expect.objectContaining({
                unit: 'quarter',
                value: 30,
                validFrom: '2026-10-01',
            }),
        ]);
        const norms = [legacy, ...asRecords(drafts)];

        // Зеркало: план текущего квартала по нормам = 30, поле 30 не трогается.
        const quarter = calcPlanPeriod({
            userIds: [25],
            codes: [CALLS],
            from: '2026-10-01',
            to: '2026-12-31',
            data: { norms, days: [], overrides: [] },
            calendar: CALENDAR,
        });
        expect(
            mirrorWrites(
                [quarter],
                [
                    {
                        userId: 25,
                        active: true,
                        values: [{ code: CALLS, value: 30 }],
                    },
                ],
            ),
        ).toEqual([]);
        // Декабрь — доля квартала по рабочим дням: 30 × 23 / 65 ≈ 10,6 при
        // календаре теста (пн–пт, праздники 1.1 и 4.11: окт 22, ноя 20,
        // дек 23); «30 / 3 = 10» — это деление по месяцам, а не по дням.
        const december = planOf(norms, '2026-12-01', '2026-12-31');
        expect(december).toBeCloseTo((30 * 23) / 65, 5);
        expect(Math.abs((december ?? 0) - 10)).toBeLessThan(1);
    });

    it('пусто и 0 — одно и то же (как у первого переноса): не в журнал, личной нормы 0 не появится; вне integer-поля — тоже нет', () => {
        expect(
            periodChangeJournalItems(
                [
                    { userId: 25, values: [{ code: CALLS, value: 0 }] },
                    { userId: 28, values: [{ code: CALLS, value: null }] },
                    {
                        userId: 26,
                        values: [{ code: CALLS, value: INT_MAX + 1 }],
                    },
                    {
                        userId: INT_MAX + 1,
                        values: [{ code: CALLS, value: 5 }],
                    },
                    { userId: 27, values: [] },
                    { userId: 29, values: [{ code: CALLS, value: INT_MAX }] },
                ],
                [CALLS],
            ),
        ).toEqual([{ userId: 29, code: CALLS, value: INT_MAX }]);
    });
});
