import {
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
    type CallReportOutcomeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import type { AiScoringSettings } from '@lib/sales-ai-analytics';
import { assembleCallFacts } from '../domain/assembler/call-facts.assembler';
import { applyPeriodScoring } from '../domain/assembler/period-scoring.util';
import {
    hasCallDate,
    type DatedLiteRow,
} from '../domain/loaders/lite-row.mapper';
import { liteRow } from './fixtures/lite-row.fixture';

/**
 * Следующий шаг при обрыве связи в сборках витрины: доля «шаг с датой» за
 * окно (строка обзора и «Внимание») и потолки оценок портала. Оборванный
 * связью разговор без даты шага — «неизвестно»: ни в числителе, ни в
 * знаменателе, правило потолка по шагу к нему не применяется.
 */
const LOST = {
    outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
    issues: [],
    prices: [],
    upsellAttempted: null,
    upsellKind: null,
    selfIntro: null,
};
const REFUSED = { ...LOST, outcome: 'refused' satisfies CallReportOutcomeCode };
const DATED = { set: true, date: '2026-09-10' };
const NO_DATE = { set: true, date: null };
const NOT_SET = { set: false, date: null };

const row = (id: string, patch: Partial<DatedLiteRow> = {}): DatedLiteRow =>
    [
        liteRow({
            transcriptionId: id,
            managerId: '10',
            callType: 'presentation',
            ...patch,
        }),
    ].filter(hasCallDate)[0];

describe('assembleCallFacts: доля «шаг с датой» при обрыве связи', () => {
    // Меньше 8 звонков доля числом не показывается — в основе 8.
    const base = [
        ...['d1', 'd2', 'd3', 'd4', 'd5', 'd6'].map(id =>
            row(id, { nextStep: DATED }),
        ),
        row('n1', { nextStep: NOT_SET }),
        row('n2', { nextStep: NOT_SET }),
    ];
    const rateOf = (rows: DatedLiteRow[]) => {
        const current = assembleCallFacts(rows, {
            to: '2026-09-06',
            timeZone: 'Europe/Moscow',
        }).get('10')?.nextStepRate.current;

        return { value: current?.value, n: current?.n };
    };

    it('обычный звонок без шага — в знаменателе: 6 из 8', () => {
        expect(rateOf(base)).toEqual({ value: 0.75, n: 8 });
    });

    it('оборванный без шага или без даты доли и знаменателя не меняет', () => {
        const rows = [
            ...base,
            row('x1', { nextStep: NOT_SET, report: LOST }),
            row('x2', { nextStep: NO_DATE, report: LOST }),
        ];

        expect(rateOf(rows)).toEqual(rateOf(base));
    });

    it('оборванный с шагом и датой считается: 7 из 9', () => {
        const rows = [...base, row('x3', { nextStep: DATED, report: LOST })];

        expect(rateOf(rows).n).toBe(9);
        expect(rateOf(rows).value).toBeCloseTo(7 / 9);
    });

    it('другой исход, шаг без даты — как раньше: 6 из 9', () => {
        const rows = [
            ...base,
            row('r1', { nextStep: NO_DATE, report: REFUSED }),
        ];

        expect(rateOf(rows).n).toBe(9);
        expect(rateOf(rows).value).toBeCloseTo(6 / 9);
    });
});

describe('applyPeriodScoring: потолок по шагу при обрыве связи', () => {
    const scoring: AiScoringSettings = {
        caps: [
            {
                ruleCode: 'closing-without-next-step',
                condition: 'nextStep.set = false',
                section: 'CLOSING',
                maxScore: 5,
                flag: 'no-next-step',
            },
        ],
        stopWords: [],
    };
    const withClosing = (id: string, patch: Partial<DatedLiteRow>) =>
        row(id, {
            sections: [
                {
                    section: 'CLOSING',
                    relevance: 90,
                    score: 8,
                    asWas: null,
                    alternatives: [],
                },
            ],
            ...patch,
        });
    const closingScore = (result: ReturnType<typeof applyPeriodScoring>) =>
        result.rows[0].sections[0].score;

    it('обычный звонок без шага: закрытие срезано до потолка', () => {
        const result = applyPeriodScoring(
            [withClosing('a', { nextStep: NOT_SET })],
            scoring,
        );

        expect(closingScore(result)).toBe(5);
        expect(result.byManager.get('10')?.caps[0]).toMatchObject({
            calls: 1,
            cut: 1,
        });
    });

    it('оборванный без шага: закрытие не режется, в следе менеджера правила нет', () => {
        const result = applyPeriodScoring(
            [withClosing('b', { nextStep: NOT_SET, report: LOST })],
            scoring,
        );

        expect(closingScore(result)).toBe(8);
        expect(result.byManager.get('10')?.caps).toEqual([]);
        expect(result.skipped).toEqual([]);
    });

    it('оборванный с шагом и датой: правило проверяется как обычно (не срабатывает)', () => {
        const result = applyPeriodScoring(
            [withClosing('c', { nextStep: DATED, report: LOST })],
            scoring,
        );

        expect(closingScore(result)).toBe(8);
        expect(result.skipped).toEqual([]);
    });
});
