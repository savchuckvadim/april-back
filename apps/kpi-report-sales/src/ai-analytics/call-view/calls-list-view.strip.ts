/**
 * Вид разбора портала в списке «Разборы звонков»: запрос не сортирует и
 * не отбирает по скрытому, ответ не несёт скрытых оценок и бейджей. Чистые
 * функции; ничего не скрыто — запрос и ответ те же, плюс поле `view`.
 */
import type { CallViewSettings } from '@lib/portal-lib/store/app-settings';
import type { CallsListSort } from '../calls/calls-list.const';
import type { CallListQuery } from '../calls/calls-list.types';
import type { CallsListBadgeFacetDto } from '../calls/dto/calls-list-badges.dto';
import type {
    CallsListItemDto,
    CallsListResponseDto,
} from '../calls/dto/calls-list.dto';
import type { CallView } from './call-view.types';
import {
    CALL_VIEW_SCORELESS_HINTS,
    hiddenCallBadgeIds,
} from './call-view.util';

/** Ответ списка до применения вида разбора портала. */
export type CallsListContent = Omit<CallsListResponseDto, 'view'>;

/** Порядок по дате — вместо порядка по скрытой оценке. */
const SORT_WITHOUT_SCORES: CallsListSort = 'date_desc';

const isScoreSort = (sort: CallsListSort): boolean =>
    sort === 'score_asc' || sort === 'score_desc';

/**
 * Фильтры запроса без скрытого: при скрытых оценках — без границ оценки
 * и порядка по оценке (порядок выдал бы оценку), скрытые бейджи из отбора
 * выпадают.
 */
export function applyCallViewToQuery(
    query: CallListQuery,
    settings: Pick<CallViewSettings, 'hideScores' | 'hideBase'>,
): CallListQuery {
    const hidden = hiddenCallBadgeIds(settings);
    const badges =
        hidden.size === 0
            ? query.badges
            : query.badges.filter(id => !hidden.has(id));
    if (!settings.hideScores) return { ...query, badges };
    return {
        ...query,
        badges,
        scoreMin: null,
        scoreMax: null,
        sort: isScoreSort(query.sort) ? SORT_WITHOUT_SCORES : query.sort,
    };
}

/** Строка без оценки AI и оценок руководителей в сводке отзывов. */
const unscoredItem = (item: CallsListItemDto): CallsListItemDto => ({
    ...item,
    aiScore: null,
    reviews: {
        ...item.reviews,
        avgLeaderScore: null,
        mine:
            item.reviews.mine === null
                ? null
                : { ...item.reviews.mine, leaderScore: null },
    },
});

/** Подсказка фасета без баллов, если у бейджа есть такая замена. */
const scorelessHint = (
    facet: CallsListBadgeFacetDto,
): CallsListBadgeFacetDto => {
    const hint = CALL_VIEW_SCORELESS_HINTS[facet.id];
    return hint === undefined ? facet : { ...facet, hint };
};

/**
 * Фасеты общих бейджей: без скрытых, а при скрытых оценках — с
 * подсказками без баллов.
 */
function facetBadgesOf(
    badges: readonly CallsListBadgeFacetDto[],
    hidden: ReadonlySet<string>,
    hideScores: boolean,
): CallsListBadgeFacetDto[] {
    const shown = badges.filter(badge => !hidden.has(badge.id));
    return hideScores ? shown.map(scorelessHint) : shown;
}

/** Ответ списка по виду разбора портала. */
export function applyCallViewToList(
    response: CallsListContent,
    view: CallView,
): CallsListResponseDto {
    const hidden = hiddenCallBadgeIds(view);
    const items = response.items.map(item => {
        const scored = view.hideScores ? unscoredItem(item) : item;
        return hidden.size === 0
            ? scored
            : {
                  ...scored,
                  badges: scored.badges.filter(badge => !hidden.has(badge.id)),
              };
    });
    const touchesFacets = hidden.size > 0 || view.hideScores;
    return {
        ...response,
        items,
        facets: touchesFacets
            ? {
                  ...response.facets,
                  badges: facetBadgesOf(
                      response.facets.badges,
                      hidden,
                      view.hideScores,
                  ),
              }
            : response.facets,
        view: { ...view },
    };
}
