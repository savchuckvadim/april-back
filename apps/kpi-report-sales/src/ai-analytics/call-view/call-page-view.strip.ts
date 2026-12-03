/**
 * Вид разбора портала на странице звонка: из готовой карточки убирается то,
 * что настройки велят скрыть. Одно место для всех переключателей; каждый
 * шаг — чистая функция «карточка → карточка», шаги не знают друг о друге.
 * Ничего не скрыто — карточка та же, плюс поле `view`.
 */
import {
    CALL_PAGE_DEAL_PROGRESS_SCALE,
    CALL_PAGE_FACT_LABELS,
    CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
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
    CallPageScoreDto,
} from '../call-page/dto/call-page.dto';
import type { CallPageViewSource, CallView } from './call-view.types';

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
/** Строки итогов про чек-листы: сами чек-листы и сверка по ним с отчётом. */
const CHECKLIST_FACT_LABELS: readonly string[] = [
    CALL_PAGE_FACT_LABELS.hvost,
    CALL_PAGE_FACT_LABELS.fiveK,
    CALL_PAGE_FACT_LABELS.reportComparison,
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
 * Пояснение к сигналу «Ошибки менеджера» несёт число: оценку раздела
 * («— 3 из 10») или счёт витков спирали. Без пояснения сигнал остаётся.
 */
const withoutSignalNotes = (
    highlights: readonly CallPageHighlightDto[],
): CallPageHighlightDto[] =>
    highlights.map(highlight =>
        highlight.kind === 'signal' ? { ...highlight, note: null } : highlight,
    );

/** Пометка о неполном разборе без слов про оценку и разделы. */
const neutralIncomplete = (score: CallPageScoreDto): CallPageScoreDto => ({
    ...score,
    incompleteNote:
        score.incompleteNote === null
            ? null
            : CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
});

/**
 * Без оценок: итоговая, взвешенная, соответствие скрипту и пояснение к
 * оценке, оценки разделов (и окраска их мест по оценке), балл продвижения
 * сделки в итогах, число в пояснении к сигналу «Ошибки менеджера».
 */
const withoutScores: PageStep = page =>
    withoutEmptySections({
        ...page,
        score: neutralIncomplete({
            ...page.score,
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
        }),
        sections: page.sections.map(section => ({ ...section, score: null })),
        facts: page.facts.flatMap(dealProgressWithoutScore),
        highlights: withoutSignalNotes(page.highlights),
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

/**
 * Без общего разбора по разделам: разделы и их места в разговоре, а если
 * сигнал «Ошибки менеджера» выведен из оценки раздела — и он.
 */
const withoutBase =
    (source: CallPageViewSource): PageStep =>
    page => ({
        ...page,
        score: neutralIncomplete(page.score),
        sections: [],
        highlights: source.signalFromSections
            ? page.highlights.filter(highlight => highlight.kind !== 'signal')
            : page.highlights,
        sectionHighlights: page.sectionHighlights.filter(
            highlight => highlight.kind !== 'section',
        ),
    });

/** Без строк чек-листов «Хвост» / «5К», сверки по ним и мест их пунктов. */
const withoutChecklists: PageStep = page => ({
    ...page,
    facts: page.facts.filter(
        fact => !CHECKLIST_FACT_LABELS.includes(fact.label),
    ),
    sectionHighlights: page.sectionHighlights.filter(
        highlight => !CHECKLIST_HIGHLIGHT_KINDS.includes(highlight.kind),
    ),
});

/**
 * Сводка методики без чисел (и сигнал без счёта витков): статусы пунктов
 * остаются. Счётчики ошибок и «спорных» — тоже числа сводки: без них; у
 * уровней цели — без «выполнено N из M», итог уровня остаётся.
 */
const withoutSummaryNumbers: PageStep = page => ({
    ...page,
    methodology:
        page.methodology === null
            ? null
            : {
                  ...withoutMethodologyCounters(page.methodology),
                  checkpointsDone: null,
                  checkpointsTotal: null,
                  spiralsNote: null,
              },
    highlights: withoutSignalNotes(page.highlights),
});

/**
 * Сводка методики без необязательных счётчиков (ошибки, «спорные») и без
 * числа выполненных критериев у уровней цели.
 */
function withoutMethodologyCounters(
    methodology: NonNullable<CallPageDto['methodology']>,
): NonNullable<CallPageDto['methodology']> {
    const rest = { ...methodology };
    delete rest.errorsFound;
    delete rest.errorsChecked;
    delete rest.checkpointsDisputed;
    if (rest.goal !== undefined) {
        rest.goal = {
            ...rest.goal,
            levels: rest.goal.levels.map(level => ({
                ...level,
                met: null,
                total: null,
            })),
        };
    }
    return rest;
}

function pageSteps(view: CallView, source: CallPageViewSource): PageStep[] {
    const steps: (PageStep | null)[] = [
        view.hideScores ? withoutScores : null,
        view.recommendationsShown ? null : withoutRecommendations,
        view.hideBase ? withoutBase(source) : null,
        view.hideChecklists ? withoutChecklists : null,
        view.summaryNumber ? null : withoutSummaryNumbers,
    ];
    return steps.filter((step): step is PageStep => step !== null);
}

/** Карточка звонка по виду разбора портала для этого зрителя. */
export function applyCallViewToPage(
    page: CallPageContent,
    view: CallView,
    source: CallPageViewSource,
): CallPageDto {
    const shaped = pageSteps(view, source).reduce(
        (acc, step) => step(acc),
        page,
    );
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
