import { CALL_PAGE_FACT_LABELS } from '../../call-page/call-page.const';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import {
    applyCallViewToLead,
    applyCallViewToPage,
} from '../call-page-view.strip';
import { callViewOf, DEFAULT_CALL_VIEW } from './call-view.fixtures';
import { fullPage, leadView } from './call-page-view.fixture';

const labelsOf = (page: Pick<CallPageContent, 'facts'>): string[] =>
    page.facts.map(fact => fact.label);
const markIdsOf = (page: Pick<CallPageContent, 'sectionHighlights'>) =>
    page.sectionHighlights.map(highlight => highlight.id);

describe('applyCallViewToPage: значения по умолчанию', () => {
    it('ничего не скрыто — карточка та же, плюс view', () => {
        const page = fullPage();

        const result = applyCallViewToPage(page, DEFAULT_CALL_VIEW);

        expect(result).toEqual({ ...fullPage(), view: DEFAULT_CALL_VIEW });
    });

    it('исходная карточка не меняется ни при каком виде', () => {
        const page = fullPage();

        applyCallViewToPage(
            page,
            callViewOf({
                hideScores: true,
                hideBase: true,
                hideChecklists: true,
                recommendationsShown: false,
                summaryNumber: false,
            }),
        );

        expect(page).toEqual(fullPage());
    });
});

describe('applyCallViewToPage: оценки скрыты', () => {
    const result = applyCallViewToPage(
        fullPage(),
        callViewOf({ hideScores: true }),
    );

    it('итоговая, взвешенная, скрипт и пояснение — null; пометка разбора остаётся', () => {
        expect(result.score).toEqual({
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
            coachingTitle: 'Срочно на разбор',
            incompleteNote: null,
        });
    });

    it('оценки разделов — null; раздел, где была только оценка, убран вместе с местом', () => {
        expect(result.sections.map(section => section.title)).toEqual([
            'Выявление потребностей',
            'Презентация',
        ]);
        expect(result.sections.every(section => section.score === null)).toBe(
            true,
        );
        expect(markIdsOf(result)).toEqual([
            'section-1',
            'need-1',
            'hvost-1',
            'five_k-1',
        ]);
    });

    it('места разделов без окраски по оценке, остальные места как были', () => {
        const tones = Object.fromEntries(
            result.sectionHighlights.map(item => [item.id, item.tone]),
        );
        expect(tones).toEqual({
            'section-1': 'neutral',
            'need-1': 'good',
            'hvost-1': 'good',
            'five_k-1': 'good',
        });
    });

    it('«Продвижение сделки» без балла и окраски по нему', () => {
        const progress = result.facts.find(
            fact => fact.label === CALL_PAGE_FACT_LABELS.dealProgress,
        );
        expect(progress).toMatchObject({
            value: 'Новый → Показ. Клиент согласился.',
            tone: 'neutral',
        });
    });

    it('«Продвижение сделки» из одного балла — строки нет', () => {
        const page = fullPage();
        page.facts = page.facts.map(fact =>
            fact.label === CALL_PAGE_FACT_LABELS.dealProgress
                ? { ...fact, value: '2 из 5' }
                : fact,
        );
        const stripped = applyCallViewToPage(
            page,
            callViewOf({ hideScores: true }),
        );
        expect(labelsOf(stripped)).not.toContain(
            CALL_PAGE_FACT_LABELS.dealProgress,
        );
    });

    it('рекомендации, чек-листы и методика не тронуты', () => {
        const page = fullPage();
        expect(result.recommendations).toEqual(page.recommendations);
        expect(result.employeeRecommendations).toBe(
            page.employeeRecommendations,
        );
        expect(result.sections[0]).toMatchObject({
            advice: 'Спросить про коллег.',
            alternatives: ['«Кто ещё работает с отчётами?»'],
        });
        expect(result.methodology).toEqual(page.methodology);
        expect(labelsOf(result)).toEqual(labelsOf(page));
        expect(result.view.hideScores).toBe(true);
    });
});

describe('applyCallViewToPage: рекомендации', () => {
    it('не отданы зрителю — нет советов, «что потренировать», срочности, советов и фраз разделов', () => {
        const result = applyCallViewToPage(
            fullPage(),
            callViewOf({
                recommendations: 'leaders',
                recommendationsShown: false,
            }),
        );

        expect(result.recommendations).toEqual([]);
        expect(result.employeeRecommendations).toBeNull();
        expect(result.score.coachingTitle).toBeNull();
        expect(result.score.score).toBe(6);
        expect(
            result.sections.map(({ title, advice, alternatives, score }) => ({
                title,
                advice,
                alternatives,
                score,
            })),
        ).toEqual([
            {
                title: 'Выявление потребностей',
                advice: null,
                alternatives: [],
                score: 4,
            },
            { title: 'Презентация', advice: null, alternatives: [], score: 8 },
            {
                title: 'Завершение разговора',
                advice: null,
                alternatives: [],
                score: 7,
            },
        ]);
        expect(result.sections[0]).toMatchObject({
            analysis: 'Спросил только про отчётность.',
            weaknesses: 'Один вопрос.',
        });
    });

    it('отданы руководителю при «только руководителям» — как было', () => {
        const page = fullPage();
        const result = applyCallViewToPage(
            page,
            callViewOf({ recommendations: 'leaders' }),
        );
        expect(result.recommendations).toEqual(page.recommendations);
        expect(result.sections).toEqual(page.sections);
        expect(result.score).toEqual(page.score);
    });

    it('вместе со скрытыми оценками раздел из одного совета исчезает целиком', () => {
        const result = applyCallViewToPage(
            fullPage(),
            callViewOf({ hideScores: true, recommendationsShown: false }),
        );
        expect(result.sections.map(section => section.title)).toEqual([
            'Выявление потребностей',
        ]);
    });
});

describe('applyCallViewToPage: общий разбор, чек-листы, число методики', () => {
    it('без общего разбора — нет разделов и их мест; методика, итоги и расшифровка остаются', () => {
        const page = fullPage();
        const result = applyCallViewToPage(
            page,
            callViewOf({ hideBase: true }),
        );

        expect(result.sections).toEqual([]);
        expect(markIdsOf(result)).toEqual(['need-1', 'hvost-1', 'five_k-1']);
        expect(result.methodology).toEqual(page.methodology);
        expect(result.facts).toEqual(page.facts);
        expect(result.transcript).toEqual(page.transcript);
        expect(result.highlights).toEqual(page.highlights);
        expect(result.score).toEqual(page.score);
    });

    it('без чек-листов — нет строк «Хвост» и «5К» и мест их пунктов', () => {
        const page = fullPage();
        const result = applyCallViewToPage(
            page,
            callViewOf({ hideChecklists: true }),
        );

        expect(labelsOf(result)).toEqual([
            'Результат звонка',
            'Потребности',
            CALL_PAGE_FACT_LABELS.dealProgress,
        ]);
        expect(markIdsOf(result)).toEqual(['section-1', 'section-2', 'need-1']);
        expect(result.sections).toEqual(page.sections);
    });

    it('без числа в сводке методики — счётчики и связки null, статусы пунктов остаются', () => {
        const page = fullPage();
        const result = applyCallViewToPage(
            page,
            callViewOf({ summaryNumber: false }),
        );

        expect(result.methodology).toEqual({
            ...page.methodology,
            checkpointsDone: null,
            checkpointsTotal: null,
            spiralsNote: null,
        });
        expect(
            result.methodology?.checkpoints.map(item => item.status),
        ).toEqual(['done', 'missed']);
    });

    it('без методики число скрывать негде — methodology остаётся null', () => {
        const page = { ...fullPage(), methodology: null };
        const result = applyCallViewToPage(
            page,
            callViewOf({ summaryNumber: false }),
        );
        expect(result.methodology).toBeNull();
    });
});

describe('applyCallViewToPage: всё сразу (вид нового клиента)', () => {
    it('нет оценок, общего разбора, чек-листов, рекомендаций и чисел методики', () => {
        const view = callViewOf({
            mode: 'goal',
            hideScores: true,
            hideBase: true,
            hideChecklists: true,
            recommendations: 'leaders',
            recommendationsShown: false,
            summaryNumber: false,
        });

        const result = applyCallViewToPage(fullPage(), view);

        expect(result.view).toEqual(view);
        expect(result.score).toEqual({
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
            coachingTitle: null,
            incompleteNote: null,
        });
        expect(result.recommendations).toEqual([]);
        expect(result.employeeRecommendations).toBeNull();
        expect(result.sections).toEqual([]);
        expect(labelsOf(result)).toEqual([
            'Результат звонка',
            'Потребности',
            CALL_PAGE_FACT_LABELS.dealProgress,
        ]);
        expect(markIdsOf(result)).toEqual(['need-1']);
        expect(result.methodology).toMatchObject({
            checkpointsDone: null,
            checkpointsTotal: null,
            spiralsNote: null,
        });
        expect(result.summary).toBe('Клиент согласился на доступ.');
        expect(result.objections).toEqual(fullPage().objections);
    });
});

describe('applyCallViewToLead', () => {
    it('оценки видны — блок отзывов тот же', () => {
        const lead = leadView();
        expect(applyCallViewToLead(lead, DEFAULT_CALL_VIEW)).toEqual(lead);
    });

    it('оценки скрыты — у моего отзыва и отзывов коллег нет оценок', () => {
        const result = applyCallViewToLead(leadView(), { hideScores: true });

        expect(result.mine).toMatchObject({
            agree: false,
            leaderScore: null,
            aiScore: null,
            comment: 'Оценка завышена',
        });
        expect(result.colleagues).toEqual([
            expect.objectContaining({
                authorName: 'Сидоров Иван',
                leaderScore: null,
                aiScore: null,
            }),
        ]);
    });

    it('моего отзыва нет — так и остаётся', () => {
        const result = applyCallViewToLead(
            { ...leadView(), mine: null },
            { hideScores: true },
        );
        expect(result.mine).toBeNull();
    });
});
