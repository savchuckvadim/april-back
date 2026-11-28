import type { CallBadgeId } from '@lib/sales-ai-analytics';
import {
    callListFacets,
    filterCallRows,
    sortCallRows,
    visibleCallRows,
} from '../calls-list.filter';
import { filterByBadges } from '../calls-list-badges.filter';
import {
    badgeContextOf,
    indexOf,
    queryOf,
    reviewOf,
    rowOf,
} from './calls-list.fixtures';

const ids = (rows: { transcriptionId: string }[]): string[] =>
    rows.map(row => row.transcriptionId);

/**
 * Ранняя запись разговора: без оценки, бейджей и пунктов методики. Главная
 * запись (№ 3) — обычная строка с числом записей.
 */
const EARLY = rowOf('1', {
    managerId: '447',
    callType: 'presentation',
    aiScore: null,
    startedAt: '2026-11-10T07:00:00.000Z',
    mainTranscriptionId: '3',
    recordOrder: 1,
});
const MAIN = rowOf('3', {
    managerId: '447',
    callType: 'presentation',
    aiScore: 6.4,
    startedAt: '2026-11-10T07:13:00.000Z',
    recordsCount: 2,
});
const OTHER = rowOf('2', {
    managerId: '512',
    callType: 'cold',
    aiScore: 8,
    startedAt: '2026-11-11T07:00:00.000Z',
});
const UNSCORED = rowOf('4', {
    managerId: '447',
    callType: 'cold',
    aiScore: null,
    startedAt: '2026-11-12T07:00:00.000Z',
});
const ROWS = [EARLY, MAIN, OTHER, UNSCORED];

describe('список разборов: ранние записи разговоров в фильтрах', () => {
    it('в обычном просмотре видны', () => {
        expect(ids(filterCallRows(ROWS, {}, queryOf()))).toEqual([
            '1',
            '3',
            '2',
            '4',
        ]);
    });

    it('менеджер и тип звонка действуют на них как на обычные строки', () => {
        expect(
            ids(filterCallRows(ROWS, {}, queryOf({ managerIds: ['447'] }))),
        ).toEqual(['1', '3', '4']);
        expect(
            ids(filterCallRows(ROWS, {}, queryOf({ managerIds: ['512'] }))),
        ).toEqual(['2']);
        expect(
            ids(
                filterCallRows(
                    ROWS,
                    {},
                    queryOf({ callTypes: ['presentation'] }),
                ),
            ),
        ).toEqual(['1', '3']);
        expect(
            ids(filterCallRows(ROWS, {}, queryOf({ callTypes: ['cold'] }))),
        ).toEqual(['2', '4']);
    });

    it('периметр: ранняя запись чужого менеджера не видна', () => {
        const visible = visibleCallRows(indexOf(ROWS), {
            role: 'op',
            visibleManagerIds: ['512'],
        });
        expect(ids(visible)).toEqual(['2']);
    });

    it('при фильтре по оценке скрыты', () => {
        expect(ids(filterCallRows(ROWS, {}, queryOf({ scoreMin: 1 })))).toEqual(
            ['3', '2'],
        );
        expect(
            ids(filterCallRows(ROWS, {}, queryOf({ scoreMax: 10 }))),
        ).toEqual(['3', '2']);
    });

    it('при любом фильтре по отзывам руководителя скрыты, и «ещё без отзыва» тоже', () => {
        const reviews = { '3': [reviewOf('10', { agree: false })] };
        expect(
            ids(filterCallRows(ROWS, reviews, queryOf({ review: 'reviewed' }))),
        ).toEqual(['3']);
        expect(
            ids(
                filterCallRows(ROWS, reviews, queryOf({ review: 'disagreed' })),
            ),
        ).toEqual(['3']);
        expect(
            ids(
                filterCallRows(
                    ROWS,
                    reviews,
                    queryOf({ review: 'not_reviewed' }),
                ),
            ),
        ).toEqual(['2', '4']);
    });

    it('при фильтре по бейджам и пунктам методики скрыты', () => {
        const badge: CallBadgeId = 'signal';
        const rows = [
            EARLY,
            rowOf('5', { badges: [badge], aiScore: 3, points: 'm' }),
        ];
        const context = badgeContextOf([], ['pres.a']);
        const byBadge = queryOf({ badges: [badge] });
        const byPoint = queryOf({
            points: [{ code: 'pres.a', state: 'missed' }],
        });

        // Ранняя запись скрыта уже на первом шаге, до фильтров по бейджам.
        expect(ids(filterCallRows(rows, {}, byBadge))).toEqual(['5']);
        expect(ids(filterCallRows(rows, {}, byPoint))).toEqual(['5']);
        expect(
            ids(
                filterByBadges(
                    filterCallRows(rows, {}, byBadge),
                    byBadge,
                    context,
                ),
            ),
        ).toEqual(['5']);
        expect(
            ids(
                filterByBadges(
                    filterCallRows(rows, {}, byPoint),
                    byPoint,
                    context,
                ),
            ),
        ).toEqual(['5']);
    });
});

describe('список разборов: порядок с ранними записями', () => {
    it('по дате ранняя запись идёт как обычная строка', () => {
        expect(ids(sortCallRows(ROWS, 'date_desc'))).toEqual([
            '4',
            '2',
            '3',
            '1',
        ]);
        expect(ids(sortCallRows(ROWS, 'date_asc'))).toEqual([
            '1',
            '3',
            '2',
            '4',
        ]);
    });

    it('по оценке идут последними — и после звонков без оценки', () => {
        expect(ids(sortCallRows(ROWS, 'score_desc'))).toEqual([
            '2',
            '3',
            '4',
            '1',
        ]);
        expect(ids(sortCallRows(ROWS, 'score_asc'))).toEqual([
            '3',
            '2',
            '4',
            '1',
        ]);
    });
});

describe('список разборов: итоговые числа без ранних записей', () => {
    it('фасеты менеджеров и типов считают только звонки', () => {
        const facets = callListFacets(ROWS, { '447': 'Иванова Мария' });

        // У менеджера 447 звонков два (главная и без оценки), ранняя запись не в счёт.
        expect(facets.managers).toEqual([
            { id: '447', name: 'Иванова Мария', count: 2 },
            { id: '512', name: null, count: 1 },
        ]);
        expect(
            facets.callTypes.map(({ code, count }) => ({ code, count })),
        ).toEqual([
            { code: 'cold', count: 2 },
            { code: 'presentation', count: 1 },
        ]);
    });

    it('менеджер, у которого только ранняя запись, в фасетах не появляется', () => {
        const facets = callListFacets([EARLY], {});

        expect(facets.managers).toEqual([]);
        expect(facets.callTypes).toEqual([]);
    });
});

describe('список разборов: выборка старой формы', () => {
    it('строки без новых полей ведут себя как раньше', () => {
        const old = [rowOf('1', { aiScore: 5 }), rowOf('2', { aiScore: null })];

        expect(ids(filterCallRows(old, {}, queryOf()))).toEqual(['1', '2']);
        expect(
            ids(filterCallRows(old, {}, queryOf({ review: 'not_reviewed' }))),
        ).toEqual(['1', '2']);
        expect(ids(sortCallRows(old, 'score_desc'))).toEqual(['1', '2']);
        expect(callListFacets(old, {}).managers).toEqual([
            { id: '447', name: null, count: 2 },
        ]);
    });
});
