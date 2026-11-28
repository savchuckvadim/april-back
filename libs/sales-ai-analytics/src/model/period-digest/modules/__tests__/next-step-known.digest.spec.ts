import {
    LOST_REPORT,
    STEP_DATED,
    STEP_NO_DATE,
    STEP_NOT_SET,
} from '../../../../__tests__/next-step-known.fixture';
import type { DatedLiteRow } from '../../../dated-lite-row';
import {
    digestCalls,
    digestContextOf,
    runDigestModule,
} from '../../__tests__/digest-context.fixture';
import { measureDigestAnchor } from '../../period-digest.anchors';
import {
    DIGEST_ANCHOR_METRIC,
    type DigestAnchorMetric,
} from '../../period-digest.codes';
import { followupStepDateModule } from '../followup-step-date.module';
import { nextStepDatedModule } from '../next-step-dated.module';

/**
 * Итоги периода по менеджеру: доли «шаг назначен», «шаг с датой» и «шаг без
 * даты на доработке» при обрыве связи. Оборванный разговор без даты шага —
 * «неизвестно» (ни в числителе, ни в знаменателе); с датой — считается;
 * обычный разговор без шага — как раньше.
 */

const CONTEXT = { lowScoreCallMax: 4 };
const stepOf =
    (metric: DigestAnchorMetric) => (rows: readonly DatedLiteRow[]) =>
        measureDigestAnchor({ metric }, rows, CONTEXT);

/** Десять обычных звонков: первые dated — с датой, остальные — без даты. */
const calls = (dated: number) =>
    digestCalls('c', 'call', 10, index => ({
        nextStep: index < dated ? STEP_DATED : STEP_NO_DATE,
    }));

/** Оборванные связью звонки без даты шага (и без шага вовсе). */
const lostCalls = () =>
    digestCalls('x', 'call', 4, index => ({
        nextStep: index % 2 === 0 ? STEP_NO_DATE : STEP_NOT_SET,
        report: LOST_REPORT,
    }));

describe('якоря и метрики периода: шаг при обрыве связи', () => {
    const dated = stepOf(DIGEST_ANCHOR_METRIC.nextStepDatedShare);
    const set = stepOf(DIGEST_ANCHOR_METRIC.nextStepSetShare);

    it('обычный звонок без даты шага остаётся в знаменателе: 4 из 10', () => {
        expect(dated(calls(4))).toEqual({ value: 0.4, n: 10 });
    });

    it('оборванные без даты шага не меняют ни доли, ни знаменателя', () => {
        expect(dated([...calls(4), ...lostCalls()])).toEqual(dated(calls(4)));
        expect(set([...calls(4), ...lostCalls()])).toEqual(set(calls(4)));
    });

    it('оборванный с шагом и датой считается как обычный: 5 из 11', () => {
        const withDated = digestCalls('y', 'call', 1, () => ({
            nextStep: STEP_DATED,
            report: LOST_REPORT,
        }));

        expect(dated([...calls(4), ...withDated])).toEqual({
            value: 5 / 11,
            n: 11,
        });
        expect(set([...calls(4), ...withDated])).toEqual({
            value: 1,
            n: 11,
        });
    });

    it('метрики менеджера (nextStepSet, nextStepDated) — те же значения, что у якорей', () => {
        const rows = [...calls(4), ...lostCalls()];
        const metrics = digestContextOf(rows).metrics;

        expect(metrics.nextStepDated).toEqual(dated(calls(4)));
        expect(metrics.nextStepSet).toEqual(set(calls(4)));
        // Звонки при этом разобраны: они в числе разобранных.
        expect(metrics.analyzed).toBe(14);
    });

    it('шаг без даты на доработке: оборванные не входят в «без даты»', () => {
        const noDate = stepOf(DIGEST_ANCHOR_METRIC.followupStepNoDateShare);
        const refine = (extra: number) =>
            digestCalls('r', 'refine', 5, index => ({
                nextStep: index < 3 ? STEP_NO_DATE : STEP_DATED,
            })).concat(
                digestCalls('q', 'refine', extra, () => ({
                    nextStep: STEP_NO_DATE,
                    report: LOST_REPORT,
                })),
            );

        expect(noDate(refine(2))).toEqual(noDate(refine(0)));
        expect(noDate(refine(0))).toEqual({ value: 0.6, n: 5 });
    });
});

describe('рекомендации периода: доказательства без оборванных', () => {
    it('«шаг с датой»: оборванные без даты в списке звонков без даты нет', () => {
        const rows = [...calls(4), ...lostCalls()];
        const below = {
            score: null,
            nextStepDated: {
                position: 'below',
                scope: 'department',
                middle: 0.58,
            },
        } as const;

        const result = runDigestModule(
            nextStepDatedModule,
            digestContextOf(rows, { standings: below }),
        );

        expect(result?.detection.baseline).toEqual({ value: 0.4, n: 10 });
        expect(result?.detection.evidence.transcriptionIds).not.toEqual(
            expect.arrayContaining(['x1']),
        );
        expect(result?.detection.evidence.transcriptionIds).toEqual(
            runDigestModule(
                nextStepDatedModule,
                digestContextOf(calls(4), { standings: below }),
            )?.detection.evidence.transcriptionIds,
        );
    });

    it('«шаг на доработке без даты»: доля и доказательства — без оборванных', () => {
        const refine = digestCalls('r', 'refine', 5, index => ({
            nextStep: index < 3 ? STEP_NO_DATE : STEP_DATED,
        }));
        const lost = digestCalls('q', 'refine', 3, () => ({
            nextStep: STEP_NO_DATE,
            report: LOST_REPORT,
        }));

        const result = runDigestModule(
            followupStepDateModule,
            digestContextOf([...refine, ...lost]),
        );

        expect(result?.detection).toMatchObject({
            baseline: { value: 0.6, n: 5 },
            evidence: { transcriptionIds: ['r1', 'r2', 'r3'] },
        });
    });
});
