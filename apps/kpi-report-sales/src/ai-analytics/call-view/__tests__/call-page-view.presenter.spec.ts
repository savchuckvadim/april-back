import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../../call-page/call-page-analysis.reader';
import { isSectionScoreSignal } from '../../call-page/call-page-highlights.presenter';
import {
    CALL_PAGE_FACT_LABELS,
    CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
} from '../../call-page/call-page.const';
import { presentCallPage } from '../../call-page/call-page.presenter';
import type { CallPageAnalysisView } from '../../call-page/call-page.types';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import { applyCallViewToPage } from '../call-page-view.strip';
import type { CallView } from '../call-view.types';
import { callViewOf, DEFAULT_CALL_VIEW } from './call-view.fixtures';

/**
 * Вид разбора поверх настоящей сборки карточки (presentCallPage): строки
 * итогов, подписи и пояснения — те, что рисует presenter, а не подделка
 * теста; источник сигнала — тот же расчёт, что в use-case.
 */
const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'unknown',
        text: 'Добрый день, это Ирина, компания Гарант.',
    },
    {
        startSec: 7,
        endSec: 14,
        speaker: 'unknown',
        text: 'Расскажите, какие задачи у бухгалтерии сейчас?',
    },
];

/** Баллы «N из 5» / «N из 10» в любом месте ответа. */
const SCORE_PATTERN = /\d+\s+из\s+(5|10)\b/;

/** Разбор с методикой (витки спирали посчитаны): сигнала из раздела нет. */
const ANALYSIS = {
    callType: 'presentation',
    summary: 'Показ системы, клиент согласился на доступ.',
    score: 7,
    weightedScore: 68,
    scriptCompliance: 80,
    scoreExplanation: 'Хороший показ.',
    coachingPriority: 'urgent',
    recommendations: ['Назвать выгоду под потребность.'],
    employeeRecommendations: 'Связка «свойство — выгода».',
    outcome: 'advanced',
    dealProgress: {
        score: 4,
        before: 'Новый',
        after: 'Показ',
        why: 'Клиент согласился.',
    },
    hvostDone: true,
    hvostAnalysis: 'желание есть',
    fiveKDone: false,
    fiveKAnalysis: 'коллеги не выяснены',
    reportComparison: 'В отчёте «хвост» отмечен, в разговоре — нет.',
    sections: [
        {
            section: 'NEEDS',
            relevance: 100,
            score: 5,
            analysis: 'Один вопрос.',
            advice: 'Спросить про коллег.',
            alternatives: ['«Кто ещё работает с отчётами?»'],
        },
    ],
    methodology: {
        title: 'Методика продаж',
        checkpointsDone: 1,
        checkpointsTotal: 2,
        spiralsFull: 1,
        spiralsMinFull: 3,
        checkpoints: [
            { title: 'Представился', status: 'done', mandatory: true },
            { title: 'Выявил потребность', status: 'missed', mandatory: true },
        ],
    },
    incompleteParts: ['movement'],
};

/**
 * Разбор без методики: показ без «свойство — связка — выгода» решён по
 * оценке раздела «Презентация» — у сигнала пояснение «— 2 из 10».
 */
const SECTION_SIGNAL_ANALYSIS = {
    ...ANALYSIS,
    presentationDone: true,
    needsFound: true,
    methodology: null,
    sections: [
        {
            section: 'PRESENTATION',
            relevance: 100,
            score: 2,
            analysis: 'Показ без выгод.',
            asWas: 'Расскажите, какие задачи у бухгалтерии сейчас',
        },
    ],
};

function viewOf(payload: unknown): CallPageAnalysisView {
    const view = readCallPageAnalysis(payload);
    if (view === null) throw new Error('разбор не прочитан');
    return view;
}

function pageOf(view: CallPageAnalysisView): CallPageContent {
    return presentCallPage({
        call: {
            startedAt: new Date('2026-11-12T09:41:00.000Z'),
            durationSec: '120',
            segments: SEGMENTS,
            text: SEGMENTS.map(segment => segment.text).join(' '),
            hasAudio: true,
        },
        view,
        managerName: 'Иванова Ирина',
        smartUrl: null,
        crmUrl: null,
    });
}

/** Как в use-case: карточка presenter-а, вид и источник сигнала из разбора. */
function shaped(payload: unknown, view: CallView) {
    const analysis = viewOf(payload);
    return applyCallViewToPage(pageOf(analysis), view, {
        signalFromSections: isSectionScoreSignal(analysis),
    });
}

const page = (): CallPageContent => pageOf(viewOf(ANALYSIS));

const factOf = (result: CallPageContent, label: string) =>
    result.facts.find(fact => fact.label === label);

describe('вид разбора поверх настоящей карточки звонка', () => {
    it('значения по умолчанию — карточка та же, что собрал presenter, плюс view', () => {
        expect(shaped(ANALYSIS, DEFAULT_CALL_VIEW)).toEqual({
            ...page(),
            view: DEFAULT_CALL_VIEW,
        });
        expect(shaped(SECTION_SIGNAL_ANALYSIS, DEFAULT_CALL_VIEW)).toEqual({
            ...pageOf(viewOf(SECTION_SIGNAL_ANALYSIS)),
            view: DEFAULT_CALL_VIEW,
        });
    });

    it('карточка presenter-а несёт всё, что умеет скрывать вид разбора', () => {
        const built = page();
        expect(built.score.score).toBe(7);
        expect(factOf(built, CALL_PAGE_FACT_LABELS.dealProgress)?.value).toBe(
            '4 из 5. Новый → Показ. Клиент согласился.',
        );
        expect(factOf(built, CALL_PAGE_FACT_LABELS.hvost)).toBeDefined();
        expect(factOf(built, CALL_PAGE_FACT_LABELS.fiveK)).toBeDefined();
        expect(
            factOf(built, CALL_PAGE_FACT_LABELS.reportComparison),
        ).toBeDefined();
        expect(built.methodology?.checkpointsDone).toBe(1);
        expect(built.methodology?.spiralsNote).not.toBeNull();
        expect(built.score.incompleteNote).toMatch(/оценка/);
    });

    it('сигнал из оценки раздела: presenter пишет балл в пояснение, источник — разделы', () => {
        const analysis = viewOf(SECTION_SIGNAL_ANALYSIS);
        const signal = pageOf(analysis).highlights.find(
            highlight => highlight.kind === 'signal',
        );
        expect(signal?.note).toMatch(SCORE_PATTERN);
        expect(isSectionScoreSignal(analysis)).toBe(true);
        expect(isSectionScoreSignal(viewOf(ANALYSIS))).toBe(false);
    });

    it('страховка: со скрытыми оценками во всём ответе нет «N из 5» и «N из 10»', () => {
        for (const payload of [ANALYSIS, SECTION_SIGNAL_ANALYSIS]) {
            const analysis = viewOf(payload);
            expect(JSON.stringify(pageOf(analysis))).toMatch(SCORE_PATTERN);

            const result = shaped(payload, callViewOf({ hideScores: true }));

            expect(JSON.stringify(result)).not.toMatch(SCORE_PATTERN);
        }
    });

    it('оценки скрыты — у «Продвижения сделки» нет балла, пометка неполного разбора нейтральная', () => {
        const result = shaped(ANALYSIS, callViewOf({ hideScores: true }));
        expect(
            factOf(result, CALL_PAGE_FACT_LABELS.dealProgress),
        ).toMatchObject({
            value: 'Новый → Показ. Клиент согласился.',
            tone: 'neutral',
        });
        expect(result.score.score).toBeNull();
        expect(result.sections[0]?.score).toBeNull();
        expect(result.score.incompleteNote).toBe(
            CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL,
        );
    });

    it('общий разбор скрыт — сигнал из оценки раздела уходит, сигнала по методике нет и не было', () => {
        const result = shaped(
            SECTION_SIGNAL_ANALYSIS,
            callViewOf({ hideBase: true }),
        );
        expect(
            result.highlights.filter(highlight => highlight.kind === 'signal'),
        ).toEqual([]);
        expect(result.sections).toEqual([]);
    });

    it('чек-листы скрыты — строк «Чек-лист ХВОСТ», «Чек-лист 5К» и сверки с отчётом нет', () => {
        const result = shaped(ANALYSIS, callViewOf({ hideChecklists: true }));
        expect(factOf(result, CALL_PAGE_FACT_LABELS.hvost)).toBeUndefined();
        expect(factOf(result, CALL_PAGE_FACT_LABELS.fiveK)).toBeUndefined();
        expect(
            factOf(result, CALL_PAGE_FACT_LABELS.reportComparison),
        ).toBeUndefined();
        expect(result.facts.length).toBe(page().facts.length - 3);
    });

    it('без числа методики и без общего разбора — статусы пунктов на месте', () => {
        const result = shaped(
            ANALYSIS,
            callViewOf({ summaryNumber: false, hideBase: true }),
        );
        expect(result.sections).toEqual([]);
        expect(result.methodology).toMatchObject({
            checkpointsDone: null,
            checkpointsTotal: null,
            spiralsNote: null,
        });
        expect(
            result.methodology?.checkpoints.map(item => item.status),
        ).toEqual(['done', 'missed']);
    });
});
