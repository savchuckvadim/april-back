import {
    CALL_PAGE_FACT_LABELS,
    CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
} from '../../call-page/call-page.const';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import { applyCallViewToLead } from '../call-page-view.strip';
import {
    applyView,
    callViewOf,
    DEFAULT_CALL_VIEW,
    SIGNAL_FROM_SECTIONS,
} from './call-view.fixtures';
import { fullPage, leadView, SIGNAL_NOTE } from './call-page-view.fixture';

const labelsOf = (page: Pick<CallPageContent, 'facts'>): string[] =>
    page.facts.map(fact => fact.label);
const markIdsOf = (page: Pick<CallPageContent, 'sectionHighlights'>) =>
    page.sectionHighlights.map(highlight => highlight.id);
const highlightIdsOf = (page: Pick<CallPageContent, 'highlights'>) =>
    page.highlights.map(highlight => highlight.id);
const signalOf = (page: Pick<CallPageContent, 'highlights'>) =>
    page.highlights.find(highlight => highlight.kind === 'signal');

describe('applyCallViewToPage: значения по умолчанию', () => {
    it('ничего не скрыто — карточка та же, плюс view', () => {
        const result = applyView(fullPage(), DEFAULT_CALL_VIEW);

        expect(result).toEqual({ ...fullPage(), view: DEFAULT_CALL_VIEW });
    });

    it('сигнал из оценки раздела при видимом общем разборе тоже на месте', () => {
        const result = applyView(
            fullPage(),
            DEFAULT_CALL_VIEW,
            SIGNAL_FROM_SECTIONS,
        );

        expect(result).toEqual({ ...fullPage(), view: DEFAULT_CALL_VIEW });
    });

    it('исходная карточка не меняется ни при каком виде', () => {
        const page = fullPage();

        applyView(
            page,
            callViewOf({
                hideScores: true,
                hideBase: true,
                hideChecklists: true,
                recommendationsShown: false,
                summaryNumber: false,
            }),
            SIGNAL_FROM_SECTIONS,
        );

        expect(page).toEqual(fullPage());
    });
});

describe('applyCallViewToPage: оценки скрыты', () => {
    const result = applyView(fullPage(), callViewOf({ hideScores: true }));

    it('итоговая, взвешенная, скрипт и пояснение — null; пометка разбора — без слов про оценку', () => {
        expect(result.score).toEqual({
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
            coachingTitle: 'Срочно на разбор',
            incompleteNote: CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
        });
    });

    it('сигнал «Ошибки менеджера» остаётся, но без пояснения с оценкой', () => {
        expect(signalOf(result)).toMatchObject({ id: 'signal-1', note: null });
        expect(highlightIdsOf(result)).toEqual(highlightIdsOf(fullPage()));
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
        const stripped = applyView(page, callViewOf({ hideScores: true }));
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

    it('во всём ответе нет баллов «N из 5» и «N из 10»', () => {
        expect(JSON.stringify(result)).not.toMatch(/\d+\s+из\s+(5|10)\b/);
        expect(JSON.stringify(fullPage())).toMatch(/\d+\s+из\s+(5|10)\b/);
    });
});

describe('applyCallViewToPage: рекомендации', () => {
    it('не отданы зрителю — нет советов, «что потренировать», срочности, советов и фраз разделов', () => {
        const result = applyView(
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
        expect(result.score.incompleteNote).toBe(
            fullPage().score.incompleteNote,
        );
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
        const result = applyView(
            page,
            callViewOf({ recommendations: 'leaders' }),
        );
        expect(result.recommendations).toEqual(page.recommendations);
        expect(result.sections).toEqual(page.sections);
        expect(result.score).toEqual(page.score);
    });

    it('вместе со скрытыми оценками раздел из одного совета исчезает целиком', () => {
        const result = applyView(
            fullPage(),
            callViewOf({ hideScores: true, recommendationsShown: false }),
        );
        expect(result.sections.map(section => section.title)).toEqual([
            'Выявление потребностей',
        ]);
    });
});

describe('applyCallViewToPage: общий разбор', () => {
    it('без общего разбора — нет разделов и их мест; методика, итоги, сигнал и расшифровка остаются', () => {
        const page = fullPage();
        const result = applyView(page, callViewOf({ hideBase: true }));

        expect(result.sections).toEqual([]);
        expect(markIdsOf(result)).toEqual(['need-1', 'hvost-1', 'five_k-1']);
        expect(result.methodology).toEqual(page.methodology);
        expect(result.facts).toEqual(page.facts);
        expect(result.transcript).toEqual(page.transcript);
        expect(result.highlights).toEqual(page.highlights);
        expect(result.score).toEqual({
            ...page.score,
            incompleteNote: CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
        });
    });

    it('сигнал из оценки раздела «Презентация» уходит вместе с общим разбором, возражения и методика остаются', () => {
        const result = applyView(
            fullPage(),
            callViewOf({ hideBase: true }),
            SIGNAL_FROM_SECTIONS,
        );

        expect(highlightIdsOf(result)).toEqual([
            'objection-1',
            'methodology-1',
        ]);
    });

    it('сигнал из оценки раздела при показанном общем разборе не трогается', () => {
        const result = applyView(
            fullPage(),
            callViewOf({ hideChecklists: true }),
            SIGNAL_FROM_SECTIONS,
        );
        expect(signalOf(result)).toMatchObject({ note: SIGNAL_NOTE });
    });

    it('пометки о неполном разборе нет — так и остаётся', () => {
        const page = fullPage();
        page.score = { ...page.score, incompleteNote: null };
        const result = applyView(
            page,
            callViewOf({ hideBase: true, hideScores: true }),
        );
        expect(result.score.incompleteNote).toBeNull();
    });
});

describe('applyCallViewToPage: чек-листы и число методики', () => {
    it('без чек-листов — нет строк «Хвост», «5К», сверки с отчётом и мест пунктов', () => {
        const page = fullPage();
        const result = applyView(page, callViewOf({ hideChecklists: true }));

        expect(labelsOf(result)).toEqual([
            'Результат звонка',
            'Потребности',
            CALL_PAGE_FACT_LABELS.dealProgress,
        ]);
        expect(markIdsOf(result)).toEqual(['section-1', 'section-2', 'need-1']);
        expect(result.sections).toEqual(page.sections);
        expect(result.score).toEqual(page.score);
    });

    it('без числа в сводке методики — счётчики, связки и пояснение сигнала null, статусы пунктов остаются', () => {
        const page = fullPage();
        const result = applyView(page, callViewOf({ summaryNumber: false }));

        expect(result.methodology).toEqual({
            ...page.methodology,
            checkpointsDone: null,
            checkpointsTotal: null,
            spiralsNote: null,
        });
        expect(
            result.methodology?.checkpoints.map(item => item.status),
        ).toEqual(['done', 'missed']);
        expect(signalOf(result)).toMatchObject({ note: null });
        expect(result.score).toEqual(page.score);
    });

    it('без числа в сводке методики — счётчиков ошибок и «спорных» тоже нет', () => {
        const base = fullPage();
        if (base.methodology === null) throw new Error('нужна методика');
        const page = {
            ...base,
            methodology: {
                ...base.methodology,
                errorsFound: 1,
                errorsChecked: 4,
                checkpointsDisputed: 2,
            },
        };
        const hidden = applyView(page, callViewOf({ summaryNumber: false }));

        expect(hidden.methodology).not.toHaveProperty('errorsFound');
        expect(hidden.methodology).not.toHaveProperty('errorsChecked');
        expect(hidden.methodology).not.toHaveProperty('checkpointsDisputed');
        expect(JSON.stringify(hidden.methodology)).not.toMatch(
            /errorsFound|errorsChecked|checkpointsDisputed/,
        );

        const shown = applyView(page, callViewOf({ summaryNumber: true }));
        expect(shown.methodology).toMatchObject({
            errorsFound: 1,
            errorsChecked: 4,
            checkpointsDisputed: 2,
        });
    });

    it('без методики число скрывать негде — methodology остаётся null', () => {
        const page = { ...fullPage(), methodology: null };
        const result = applyView(page, callViewOf({ summaryNumber: false }));
        expect(result.methodology).toBeNull();
    });
});

describe('applyCallViewToPage: всё сразу (вид нового клиента)', () => {
    it('нет оценок, общего разбора, чек-листов, рекомендаций, чисел методики и сигнала из раздела', () => {
        const view = callViewOf({
            mode: 'goal',
            hideScores: true,
            hideBase: true,
            hideChecklists: true,
            recommendations: 'leaders',
            recommendationsShown: false,
            summaryNumber: false,
        });

        const result = applyView(fullPage(), view, SIGNAL_FROM_SECTIONS);

        expect(result.view).toEqual(view);
        expect(result.score).toEqual({
            score: null,
            weightedScore: null,
            scriptCompliance: null,
            explanation: null,
            coachingTitle: null,
            incompleteNote: CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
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
        expect(highlightIdsOf(result)).toEqual([
            'objection-1',
            'methodology-1',
        ]);
        expect(result.methodology).toMatchObject({
            checkpointsDone: null,
            checkpointsTotal: null,
            spiralsNote: null,
        });
        expect(result.summary).toBe('Клиент согласился на доступ.');
        expect(result.objections).toEqual(fullPage().objections);
        expect(JSON.stringify(result)).not.toMatch(/\d+\s+из\s+(5|10)\b/);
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
