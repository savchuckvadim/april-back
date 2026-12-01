import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../../call-page/call-page-analysis.reader';
import { CALL_PAGE_FACT_LABELS } from '../../call-page/call-page.const';
import { presentCallPage } from '../../call-page/call-page.presenter';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import { applyCallViewToPage } from '../call-page-view.strip';
import { callViewOf, DEFAULT_CALL_VIEW } from './call-view.fixtures';

/**
 * Вид разбора поверх настоящей сборки карточки (presentCallPage): строки
 * итогов и их подписи — те, что рисует presenter, а не подделка теста.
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
};

function page(): CallPageContent {
    const view = readCallPageAnalysis(ANALYSIS);
    if (view === null) throw new Error('разбор не прочитан');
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

const factOf = (result: CallPageContent, label: string) =>
    result.facts.find(fact => fact.label === label);

describe('вид разбора поверх настоящей карточки звонка', () => {
    it('значения по умолчанию — карточка та же, что собрал presenter, плюс view', () => {
        expect(applyCallViewToPage(page(), DEFAULT_CALL_VIEW)).toEqual({
            ...page(),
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
        expect(built.methodology?.checkpointsDone).toBe(1);
        expect(built.methodology?.spiralsNote).not.toBeNull();
    });

    it('оценки скрыты — у «Продвижения сделки» нет балла', () => {
        const result = applyCallViewToPage(
            page(),
            callViewOf({ hideScores: true }),
        );
        expect(
            factOf(result, CALL_PAGE_FACT_LABELS.dealProgress),
        ).toMatchObject({
            value: 'Новый → Показ. Клиент согласился.',
            tone: 'neutral',
        });
        expect(result.score.score).toBeNull();
        expect(result.sections[0]?.score).toBeNull();
    });

    it('чек-листы скрыты — строк «Чек-лист ХВОСТ» и «Чек-лист 5К» нет', () => {
        const result = applyCallViewToPage(
            page(),
            callViewOf({ hideChecklists: true }),
        );
        expect(factOf(result, CALL_PAGE_FACT_LABELS.hvost)).toBeUndefined();
        expect(factOf(result, CALL_PAGE_FACT_LABELS.fiveK)).toBeUndefined();
        expect(result.facts.length).toBe(page().facts.length - 2);
    });

    it('без числа методики и без общего разбора — статусы пунктов на месте', () => {
        const result = applyCallViewToPage(
            page(),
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
