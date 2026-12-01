/**
 * Вид разбора портала в списке «Разборы звонков»: запрос не сортирует и
 * не отбирает по скрытому, ответ не несёт скрытых оценок и бейджей. Чистые
 * функции; ничего не скрыто — запрос и ответ те же, плюс поле `view`.
 */
import type { CallViewSettings } from '@lib/portal-lib/store/app-settings';
import type { CallsListSort } from '../calls/calls-list.const';
import type { CallListQuery } from '../calls/calls-list.types';
import type {
    CallsListItemDto,
    CallsListResponseDto,
} from '../calls/dto/calls-list.dto';
import type { CallView } from './call-view.types';
import { hiddenCallBadgeIds } from './call-view.util';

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

/** Ответ списка по виду разбора портала. */
export function applyCallViewToList(
    response: CallsListContent,
    view: CallView,
): CallsListResponseDto {
    const hidden = hiddenCallBadgeIds(view);
    const visible = <T extends { id: string }>(badges: readonly T[]): T[] =>
        badges.filter(badge => !hidden.has(badge.id));
    const items = response.items.map(item => {
        const scored = view.hideScores ? unscoredItem(item) : item;
        return hidden.size === 0
            ? scored
            : { ...scored, badges: visible(scored.badges) };
    });
    return {
        ...response,
        items,
        facets:
            hidden.size === 0
                ? response.facets
                : {
                      ...response.facets,
                      badges: visible(response.facets.badges),
                  },
        view: { ...view },
    };
}
