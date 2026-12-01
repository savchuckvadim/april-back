import { CALL_BADGES } from '@lib/sales-ai-analytics';
import { queryOf } from '../../calls/__tests__/calls-list.fixtures';
import type { CallsListItemDto } from '../../calls/dto/calls-list.dto';
import {
    applyCallViewToList,
    applyCallViewToQuery,
    type CallsListContent,
} from '../calls-list-view.strip';
import { callViewOf, DEFAULT_CALL_VIEW } from './call-view.fixtures';

const badgeOf = (id: string) => ({
    id,
    title: `Бейдж ${id}`,
    tone: 'warn' as const,
});

const itemOf = (
    transcriptionId: string,
    badges: string[],
): CallsListItemDto => ({
    transcriptionId,
    startedAt: '2026-11-10T08:00:00.000Z',
    managerId: '447',
    managerName: 'Иванова Мария',
    durationSec: 120,
    callType: 'presentation',
    callTypeTitle: 'Презентация',
    aiScore: 6.4,
    client: 'ООО «Ромашка»',
    reviews: {
        count: 1,
        disagreeCount: 1,
        avgLeaderScore: 3,
        mine: { leaderScore: 3, agree: false },
        lastAt: '2026-11-11T08:00:00.000Z',
    },
    badges: badges.map(badgeOf),
    url: `https://site/call/${transcriptionId}`,
});

/** Ответ списка: в строках и фасетах есть «Оценка срезана» и «Слабо: раздел». */
function listOf(): CallsListContent {
    return {
        items: [
            itemOf('1', ['step_missing', 'capped', 'weak_needs']),
            {
                ...itemOf('2', ['m:pres.a']),
                reviews: {
                    count: 0,
                    disagreeCount: 0,
                    avgLeaderScore: null,
                    mine: null,
                    lastAt: null,
                },
            },
        ],
        total: 2,
        page: 1,
        pageSize: 25,
        facets: {
            managers: [{ id: '447', name: 'Иванова Мария', count: 2 }],
            callTypes: [
                { code: 'presentation', title: 'Презентация', count: 2 },
            ],
            badges: CALL_BADGES.map(def => ({
                id: def.id,
                title: def.title,
                hint: def.hint,
                tone: def.tone,
                family: def.family,
                main: def.main,
                count: 1,
                since: def.since,
            })),
            points: [],
            methodology: null,
        },
        callTypesLock: null,
    };
}

const facetIdsOf = (list: CallsListContent): string[] =>
    list.facets.badges.map(badge => badge.id);

describe('applyCallViewToQuery', () => {
    it('по умолчанию — запрос тот же', () => {
        const query = queryOf({
            scoreMin: 3,
            scoreMax: 8,
            sort: 'score_desc',
            badges: ['capped', 'weak_needs', 'signal'],
        });
        expect(applyCallViewToQuery(query, DEFAULT_CALL_VIEW)).toEqual(query);
    });

    it('оценки скрыты — без границ оценки, порядок по оценке → по дате, без «Оценка срезана» и «Слабо: раздел»', () => {
        const query = queryOf({
            scoreMin: 3,
            scoreMax: 8,
            sort: 'score_asc',
            badges: ['capped', 'weak_needs', 'signal', 'progress_low'],
        });
        expect(
            applyCallViewToQuery(query, callViewOf({ hideScores: true })),
        ).toEqual({
            ...query,
            scoreMin: null,
            scoreMax: null,
            sort: 'date_desc',
            badges: ['signal', 'progress_low'],
        });
    });

    it('оценки скрыты — порядок по дате остаётся как выбран', () => {
        const query = queryOf({ sort: 'date_asc' });
        expect(
            applyCallViewToQuery(query, callViewOf({ hideScores: true })).sort,
        ).toBe('date_asc');
    });

    it('общий разбор скрыт — бейджи «Слабо: раздел» выпадают из отбора, оценки остаются', () => {
        const query = queryOf({
            scoreMin: 5,
            sort: 'score_desc',
            badges: ['weak_needs', 'weak_closing', 'capped'],
        });
        expect(
            applyCallViewToQuery(query, callViewOf({ hideBase: true })),
        ).toEqual({ ...query, badges: ['capped'] });
    });
});

describe('applyCallViewToList', () => {
    it('по умолчанию — ответ тот же, плюс view', () => {
        expect(applyCallViewToList(listOf(), DEFAULT_CALL_VIEW)).toEqual({
            ...listOf(),
            view: DEFAULT_CALL_VIEW,
        });
    });

    it('оценки скрыты — нет оценки AI, средней и моей оценки, бейджей «Оценка срезана» и «Слабо: раздел»', () => {
        const result = applyCallViewToList(
            listOf(),
            callViewOf({ hideScores: true }),
        );

        const [first, second] = result.items;
        expect(first.aiScore).toBeNull();
        expect(first.reviews).toEqual({
            count: 1,
            disagreeCount: 1,
            avgLeaderScore: null,
            mine: { leaderScore: null, agree: false },
            lastAt: '2026-11-11T08:00:00.000Z',
        });
        expect(first.badges.map(badge => badge.id)).toEqual(['step_missing']);
        expect(second.reviews.mine).toBeNull();
        expect(second.badges.map(badge => badge.id)).toEqual(['m:pres.a']);
        expect(facetIdsOf(result)).not.toContain('capped');
        expect(facetIdsOf(result).filter(id => id.startsWith('weak_'))).toEqual(
            [],
        );
        expect(result.view.hideScores).toBe(true);
    });

    it('оценки скрыты — «Сделка не продвинулась» остаётся, но подсказка без баллов', () => {
        const result = applyCallViewToList(
            listOf(),
            callViewOf({ hideScores: true }),
        );

        const progress = result.facets.badges.find(
            badge => badge.id === 'progress_low',
        );
        expect(progress).toMatchObject({
            title: 'Сделка не продвинулась',
            hint: 'По итогам звонка сделка не продвинулась.',
        });
        expect(
            JSON.stringify(result.facets.badges.map(badge => badge.hint)),
        ).not.toMatch(/\d+\s+из\s+(5|10)\b/);
    });

    it('оценки видны — подсказка «Сделка не продвинулась» из справочника', () => {
        const result = applyCallViewToList(
            listOf(),
            callViewOf({ hideBase: true }),
        );
        expect(
            result.facets.badges.find(badge => badge.id === 'progress_low')
                ?.hint,
        ).toBe(CALL_BADGES.find(def => def.id === 'progress_low')?.hint);
    });

    it('общий разбор скрыт — нет бейджей «Слабо: раздел» ни в строках, ни в фасетах', () => {
        const result = applyCallViewToList(
            listOf(),
            callViewOf({ hideBase: true }),
        );

        expect(result.items[0].badges.map(badge => badge.id)).toEqual([
            'step_missing',
            'capped',
        ]);
        expect(result.items[0].aiScore).toBe(6.4);
        expect(facetIdsOf(result).filter(id => id.startsWith('weak_'))).toEqual(
            [],
        );
        expect(facetIdsOf(result)).toContain('capped');
    });

    it('исходный ответ не меняется', () => {
        const list = listOf();
        applyCallViewToList(
            list,
            callViewOf({ hideScores: true, hideBase: true }),
        );
        expect(list).toEqual(listOf());
    });

    it('чек-листы, рекомендации и число методики на список не влияют', () => {
        const view = callViewOf({
            hideChecklists: true,
            recommendations: 'none',
            recommendationsShown: false,
            summaryNumber: false,
        });
        expect(applyCallViewToList(listOf(), view)).toEqual({
            ...listOf(),
            view,
        });
    });
});
