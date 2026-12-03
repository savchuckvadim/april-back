import { callBadgeState, type CallBadgeState } from '@lib/sales-ai-analytics';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import { buildCallPageHighlights } from '../call-page-highlights.presenter';

/**
 * Строка «Потребности» на странице звонка и бейдж «Потребности не выявлены»
 * в списке разобранных звонков — одно правило (02.12.2026): при исходе «связь
 * прервалась» или неактуальном разделе потребностей судить не по чему, и
 * страница не показывает красное «не выявлены», как список не показывает
 * бейдж.
 */
function needsFactOf(payload: Record<string, unknown>) {
    const view = readCallPageAnalysis({ callType: 'presentation', ...payload });
    if (view === null) throw new Error('разбор не прочитан');

    return buildCallPageFacts(view).find(fact => fact.label === 'Потребности');
}

/** Бейдж списка по тем же фактам разбора. */
function badgeOf(payload: {
    needsFound: boolean;
    outcome: string;
    needsRelevance?: number;
}): CallBadgeState {
    return callBadgeState('needs_missing', {
        analysisPresent: true,
        nextStep: null,
        objections: [],
        riskFlags: [],
        sections:
            payload.needsRelevance === undefined
                ? []
                : [
                      {
                          section: 'NEEDS',
                          relevance: payload.needsRelevance,
                          score: 3,
                          asWas: null,
                          alternatives: [],
                      },
                  ],
        style: {
            talkRatioPct: null,
            questionsCount: null,
            needsFound: payload.needsFound,
            needsCount: null,
            presentationDone: null,
            productsOfferedCount: null,
            priceDiscussed: null,
            competitorsCount: null,
            refusalCategory: null,
            interlocutorRole: null,
            productive: null,
            scriptCompliance: null,
            callDirection: null,
        },
        report: {
            outcome: payload.outcome,
            issues: [],
            prices: [],
            upsellAttempted: null,
            upsellKind: null,
            selfIntro: null,
        },
    });
}

const needsSection = (relevance: number) => ({
    section: 'NEEDS',
    relevance,
    score: 3,
    analysis: 'Потребности не выяснены.',
});

describe('страница звонка: строка «Потребности» по общему правилу со списком', () => {
    it('исход «связь прервалась», раздел актуален — «нельзя судить: связь прервалась», без красного; бейджа в списке тоже нет', () => {
        expect(
            needsFactOf({
                needsFound: false,
                outcome: 'connection_lost',
                sections: [needsSection(80)],
            }),
        ).toMatchObject({
            value: 'нельзя судить: связь прервалась',
            tone: 'neutral',
        });
        expect(
            needsFactOf({ needsFound: false, outcome: 'connection_lost' }),
        ).toMatchObject({ value: 'нельзя судить: связь прервалась' });
        expect(
            badgeOf({
                needsFound: false,
                outcome: 'connection_lost',
                needsRelevance: 80,
            }),
        ).toBe('unknown');
    });

    it('исход «связь прервалась» и раздел неактуален — «не оценивались»', () => {
        expect(
            needsFactOf({
                needsFound: false,
                outcome: 'connection_lost',
                sections: [needsSection(0)],
            }),
        ).toMatchObject({ value: 'не оценивались', tone: 'neutral' });
    });

    it('раздел потребностей неактуален — «не оценивались»; бейдж — «неизвестно»', () => {
        expect(
            needsFactOf({
                needsFound: false,
                outcome: 'postponed',
                sections: [needsSection(0)],
            }),
        ).toMatchObject({ value: 'не оценивались', tone: 'neutral' });
        expect(
            badgeOf({
                needsFound: false,
                outcome: 'postponed',
                needsRelevance: 0,
            }),
        ).toBe('unknown');
    });

    it('обычный звонок без потребностей — красное «не выявлены»; в списке бейдж есть', () => {
        expect(
            needsFactOf({
                needsFound: false,
                outcome: 'postponed',
                sections: [needsSection(100)],
            }),
        ).toMatchObject({ value: 'не выявлены', tone: 'bad' });
        expect(
            badgeOf({
                needsFound: false,
                outcome: 'postponed',
                needsRelevance: 100,
            }),
        ).toBe('yes');
    });

    it('сбой «связь прервалась» в списке сбоев при другом исходе — «не выявлены», как и в списке', () => {
        expect(
            needsFactOf({
                needsFound: false,
                outcome: 'postponed',
                issues: [{ code: 'connection_lost', quote: null }],
            }),
        ).toMatchObject({ value: 'не выявлены', tone: 'bad' });
    });

    it('потребности выявлены — как раньше, и при обрыве связи', () => {
        expect(
            needsFactOf({
                needsFound: true,
                outcome: 'connection_lost',
                needs: ['Судебная практика'],
            }),
        ).toMatchObject({ value: 'Судебная практика', tone: 'good' });
    });

    it('признака нет — строки нет', () => {
        expect(needsFactOf({ outcome: 'connection_lost' })).toBeUndefined();
    });
});

describe('страница звонка: подсветка сигнала «Презентация без выявленных потребностей» — то же правило', () => {
    const SEGMENTS = [
        'Добрый день, это Ирина, компания Гарант.',
        'Давайте я сразу покажу систему.',
    ].map((text, index) => ({
        index,
        startSec: index * 10,
        endSec: index * 10 + 9,
        speaker: null,
        text,
    }));

    /** Подписи подсветок-сигналов страницы по фактам разбора. */
    function signalLabelsOf(outcome: string): string[] {
        const view = readCallPageAnalysis({
            callType: 'presentation',
            presentationDone: true,
            needsFound: false,
            outcome,
            sections: [
                {
                    ...needsSection(100),
                    asWas: 'Давайте я сразу покажу систему.',
                },
            ],
        });
        if (view === null) throw new Error('разбор не прочитан');

        return buildCallPageHighlights(view, SEGMENTS, 20)
            .highlights.filter(item => item.kind === 'signal')
            .map(item => item.label);
    }

    it('обычный звонок без потребностей — подсветка сигнала есть (строка «не выявлены» красная)', () => {
        expect(signalLabelsOf('postponed')).toEqual([
            'Презентация без выявленных потребностей',
        ]);
    });

    it('исход «связь прервалась» — подсветки сигнала нет (строка «нельзя судить», нейтральная)', () => {
        expect(signalLabelsOf('connection_lost')).toEqual([]);
    });
});
