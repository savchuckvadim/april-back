import { CORE_CAPS } from '../core-caps.const';
import {
    buildMethodologyFacts,
    evaluateMethodology,
} from '../methodology-evaluate';
import { modelCheckpointResults } from '../methodology-model-results';
import type {
    MethodologyAnalysisView,
    MethodologyPassRaw,
} from '../methodology-result.types';
import {
    checkpointsForType,
    type CheckpointStatus,
    type Methodology,
} from '../methodology.types';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';
import {
    METHODOLOGY as CONNECTION_LOST_METHODOLOGY,
    view,
} from './methodology-connection-lost.fixtures';
import { STABILITY_METHODOLOGY } from './methodology-stability.fixture';

/**
 * Методика без поля `facts` (07.12.2026) считается как раньше до байта:
 * сверка с фактами разбора — единственное новое в расчёте пунктов — без
 * поля ничего не меняет, а новые факты шага (вид, «есть когда») без
 * условий на них не влияют ни на пункты, ни на ограничители. Методики —
 * существующие фикстуры и встроенная методика.
 */

const METHODOLOGIES: [string, Methodology][] = [
    ['встроенная (Полянского)', POLYANSKY_METHODOLOGY],
    ['образец обрыва связи', CONNECTION_LOST_METHODOLOGY],
    ['образец устойчивости', STABILITY_METHODOLOGY],
];

/** Ответ модели по всем модельным пунктам типа одним статусом. */
const passOf = (
    methodology: Methodology,
    status: CheckpointStatus,
): MethodologyPassRaw => ({
    checkpoints: checkpointsForType(methodology, 'presentation')
        .filter(checkpoint => checkpoint.rule === undefined)
        .map(checkpoint => ({
            code: checkpoint.code,
            status,
            quote: status === 'done' ? `цитата ${checkpoint.code}` : null,
            startSec: null,
            endSec: null,
        })),
    spirals: null,
});

/** Шаг-показ со временем — как в разборе 5813, с видом шага и без него. */
const WITH_KIND: MethodologyAnalysisView = view({
    nextStep: { set: true, kind: 'presentation', date: null, time: '13:00' },
});
const WITHOUT_KIND: MethodologyAnalysisView = view({
    nextStep: { set: true, date: null, time: '13:00' },
});

describe.each(METHODOLOGIES)(
    'методика без facts — %s',
    (_name, methodology) => {
        it('у пунктов нет поля facts (фикстура честная)', () => {
            expect(methodology.checkpoints.some(item => 'facts' in item)).toBe(
                false,
            );
        });

        it.each<CheckpointStatus>(['done', 'missed', 'not_applicable'])(
            'пункты модели со сверкой и без — байт в байт (все «%s»)',
            status => {
                const pass = passOf(methodology, status);
                const facts = buildMethodologyFacts(WITH_KIND, null);
                expect(
                    JSON.stringify(
                        modelCheckpointResults(
                            methodology,
                            'presentation',
                            pass,
                            false,
                            undefined,
                            facts,
                        ),
                    ),
                ).toBe(
                    JSON.stringify(
                        modelCheckpointResults(
                            methodology,
                            'presentation',
                            pass,
                            false,
                        ),
                    ),
                );
            },
        );

        it.each<CheckpointStatus>(['done', 'missed'])(
            'итог с видом шага и без него — байт в байт (все «%s»)',
            status => {
                const run = (analysis: MethodologyAnalysisView) =>
                    JSON.stringify(
                        evaluateMethodology({
                            view: analysis,
                            methodology,
                            pass: passOf(methodology, status),
                            coreCaps: CORE_CAPS,
                            norms: { talkRatioPct: 60 },
                        }),
                    );
                expect(run(WITH_KIND)).toBe(run(WITHOUT_KIND));
            },
        );
    },
);

describe('новые факты шага', () => {
    it('вид шага и «есть дата или время» — из среза разбора', () => {
        expect(buildMethodologyFacts(WITH_KIND, null)).toMatchObject({
            nextStepSet: true,
            nextStepKind: 'presentation',
            nextStepHasWhen: true,
        });
        expect(
            buildMethodologyFacts(
                view({ nextStep: { set: true, date: ' ', time: null } }),
                null,
            ),
        ).toMatchObject({ nextStepKind: null, nextStepHasWhen: false });
        expect(
            buildMethodologyFacts(
                view({ nextStep: { set: true, date: '2026-12-16' } }),
                null,
            ),
        ).toMatchObject({ nextStepHasWhen: true });
    });

    it('шага в срезе нет — факты неизвестны; шаг null — пусто', () => {
        const unknown = buildMethodologyFacts(
            { callType: 'presentation', sections: [] },
            null,
        );
        expect('nextStepKind' in unknown).toBe(false);
        expect('nextStepHasWhen' in unknown).toBe(false);
        expect(
            buildMethodologyFacts(view({ nextStep: null }), null),
        ).toMatchObject({ nextStepKind: null, nextStepHasWhen: false });
    });
});
