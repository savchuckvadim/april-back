/**
 * Вид разбора портала на странице звонка: из готовой карточки убирается то,
 * что настройки велят скрыть. Одно место для всех переключателей; каждый
 * шаг — чистая функция «карточка → карточка», шаги не знают друг о друге.
 * Ничего не скрыто — карточка та же, плюс поле `view`.
 */
import {
    CALL_PAGE_DEAL_PROGRESS_SCALE,
    CALL_PAGE_FACT_LABELS,
    type CallPageHighlightKind,
    type CallPageTone,
} from '../call-page/call-page.const';
import type {
    CallPageLeadReviewDto,
    CallPageLeadViewDto,
} from '../call-page/dto/call-page-lead.dto';
import type {
    CallPageFactDto,
    CallPageHighlightDto,
    CallPageSectionDto,
} from '../call-page/dto/call-page-parts.dto';
import type {
    CallPageContent,
    CallPageDto,
} from '../call-page/dto/call-page.dto';
import type { CallView } from './call-view.types';

type PageStep = (page: CallPageContent) => CallPageContent;

/** Окраска без оценки. */
const NEUTRAL: CallPageTone = 'neutral';

/** «3 из 5. » в начале строки «Продвижение сделки». */
const DEAL_PROGRESS_SCORE_PREFIX = new RegExp(
    `^\\d+ из ${CALL_PAGE_DEAL_PROGRESS_SCALE}(?:\\. |$)`,
);

/** Подсветки мест чек-листов «Хвост» и «5К». */
const CHECKLIST_HIGHLIGHT_KINDS: readonly CallPageHighlightKind[] = [
    'hvost',
    'five_k',
];
const CHECKLIST_FACT_LABELS: readonly string[] = [
    CALL_PAGE_FACT_LABELS.hvost,
    CALL_PAGE_FACT_LABELS.fiveK,
];

/** В разделе не осталось ничего, кроме названия и цитаты. */
const isSectionEmpty = (section: CallPageSectionDto): boolean =>
    section.score === null &&
    section.analysis === null &&
    section.asWas === null &&
    section.weaknesses === null &&
    section.advice === null &&
    section.alternatives.length === 0;

/** Пустые после скрытия разделы — вон вместе со своими местами в разговоре. */
function withoutEmptySections(page: CallPageContent): CallPageContent {
    const emptyIds = new Set(
        page.sections
            .filter(isSectionEmpty)
            .map(section => section.highlightId)
            .filter((id): id is string => id !== null),
    );
    return {
        ...page,
        sections: page.sections.filter(section => !isSectionEmpty(section)),
        sectionHighlights: page.sectionHighlights.filter(
            highlight => !emptyIds.has(highlight.id),
        ),
    };
}

/** «Продвижение сделки» без балла и окраски по нему; остался пустым — без строки. */
function dealProgressWithoutScore(fact: CallPageFactDto): CallPageFactDto[] {
    if (fact.label !== CALL_PAGE_FACT_LABELS.dealProgress) return [fact];
    const value = fact.value.replace(DEAL_PROGRESS_SCORE_PREFIX, '').trim();
    return value === '' ? [] : [{ ...fact, value, tone: NEUTRAL }];
}

/** Место раздела окрашено по его оценке — без оценки окраска нейтральная. */
const sectionToneless = (
    highlight: CallPageHighlightDto,
): CallPageHighlightDto =>
    highlight.kind === 'section' ? { ...highlight, tone: NEUTRAL } : highlight;

/**
 * Без оценок: итоговая, взвешенная, соответствие скрипту и пояснение к
 * оценке, оценки разделов (и окраска их мест по оценке), балл продвижения
 * сделки в итогах.
 */
const withoutScores: PageStep = page =>
    withoutEmptySections({
        ...page,
        score: {
            ...page.score,
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
        },
        sections: page.sections.map(section => ({ ...section, score: null })),
        facts: page.facts.flatMap(dealProgressWithoutScore),
        sectionHighlights: page.sectionHighlights.map(sectionToneless),
    });

/**
 * Без рекомендаций: советы по звонку, «что потренировать», пометка о
 * срочности разбора, советы и варианты фраз в разделах.
 */
const withoutRecommendations: PageStep = page =>
    withoutEmptySections({
        ...page,
        score: { ...page.score, coachingTitle: null },
        recommendations: [],
        employeeRecommendations: null,
        sections: page.sections.map(section => ({
            ...section,
            advice: null,
            alternatives: [],
        })),
    });

/** Без общего разбора по разделам и мест разделов в разговоре. */
const withoutBase: PageStep = page => ({
    ...page,
    sections: [],
    sectionHighlights: page.sectionHighlights.filter(
        highlight => highlight.kind !== 'section',
    ),
});

/** Без строк «Чек-лист ХВОСТ» / «Чек-лист 5К» и мест их пунктов. */
const withoutChecklists: PageStep = page => ({
    ...page,
    facts: page.facts.filter(
        fact => !CHECKLIST_FACT_LABELS.includes(fact.label),
    ),
    sectionHighlights: page.sectionHighlights.filter(
        highlight => !CHECKLIST_HIGHLIGHT_KINDS.includes(highlight.kind),
    ),
});

/** Сводка методики без чисел: статусы пунктов остаются. */
const withoutSummaryNumbers: PageStep = page => ({
    ...page,
    methodology:
        page.methodology === null
            ? null
            : {
                  ...page.methodology,
                  checkpointsDone: null,
                  checkpointsTotal: null,
                  spiralsNote: null,
              },
});

function pageSteps(view: CallView): PageStep[] {
    const steps: (PageStep | null)[] = [
        view.hideScores ? withoutScores : null,
        view.recommendationsShown ? null : withoutRecommendations,
        view.hideBase ? withoutBase : null,
        view.hideChecklists ? withoutChecklists : null,
        view.summaryNumber ? null : withoutSummaryNumbers,
    ];
    return steps.filter((step): step is PageStep => step !== null);
}

/** Карточка звонка по виду разбора портала для этого зрителя. */
export function applyCallViewToPage(
    page: CallPageContent,
    view: CallView,
): CallPageDto {
    const shaped = pageSteps(view).reduce((acc, step) => step(acc), page);
    return { ...shaped, view: { ...view } };
}

/** Отзыв руководителя без его оценки и снимка оценки AI. */
const unscoredReview = (
    review: CallPageLeadReviewDto,
): CallPageLeadReviewDto => ({ ...review, leaderScore: null, aiScore: null });

/**
 * Блок отзывов руководителей по виду разбора: при скрытых оценках — без
 * оценки руководителя и снимка оценки AI в каждом отзыве.
 */
export function applyCallViewToLead(
    lead: CallPageLeadViewDto,
    view: Pick<CallView, 'hideScores'>,
): CallPageLeadViewDto {
    if (!view.hideScores) return lead;
    return {
        ...lead,
        mine: lead.mine === null ? null : unscoredReview(lead.mine),
        colleagues: lead.colleagues.map(unscoredReview),
    };
}
