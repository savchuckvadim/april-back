import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type { MethodologyCheckpointFacts } from '../methodology-facts.types';
import {
    contradictsFacts,
    factsListHolds,
} from '../methodology-facts-conflict';
import type {
    MethodologyEvaluation,
    MethodologyNextStepView,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type {
    CheckpointStatus,
    Methodology,
    MethodologyCheckpoint,
} from '../methodology.types';
import { CHECKPOINTS, GOAL } from './methodology-goal.fixture';
import { answer, pointOf } from './methodology-stability.fixture';

/**
 * Пункт методики против фактов разбора (прод 07.12.2026, звонок 5813):
 * «Следующий шаг: показ системы, с часу до двух», а пункт «Назначил
 * демонстрацию» — «пропущен», и блок цели писал «Цель не достигнута».
 * Пункт, который спорит с фактами, — «спорно» (facts_conflict): не
 * засчитывается, не штрафует, главным проколом не становится.
 */

const DEMO = 'pres.demo_agreed';

const CONFIRM_5813: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
        { op: 'is', field: 'nextStepHasWhen', value: true },
    ],
};

const STEP_5813: MethodologyNextStepView = {
    set: true,
    kind: 'presentation',
    date: null,
    time: 'с часу до двух',
};

function methodologyWith(
    facts: MethodologyCheckpointFacts | undefined,
    code = DEMO,
): Methodology {
    return {
        code: 'goal',
        title: 'Цель',
        version: '1.0.0',
        types: ['presentation'],
        principles: [],
        checkpoints: CHECKPOINTS.map(
            (checkpoint): MethodologyCheckpoint =>
                checkpoint.code === code && facts !== undefined
                    ? { ...checkpoint, facts }
                    : checkpoint,
        ),
        caps: [],
        spirals: { enabled: false, minFull: 0, types: [] },
        goals: [GOAL],
    };
}

/** Ответы модели: всё выполнено, ошибки не было; `over` — поправки статусов. */
function answers(
    over: Record<string, CheckpointStatus> = {},
): MethodologyPassRaw['checkpoints'] {
    const base: Record<string, CheckpointStatus> = {
        'pres.needs': 'done',
        'pres.price_early': 'missed',
        [DEMO]: 'done',
        'pres.decision_maker': 'done',
        'pres.client_ready': 'done',
        'pres.summary': 'done',
    };
    return Object.entries({ ...base, ...over }).map(([code, status]) =>
        answer(code, status),
    );
}

function evaluate(
    methodology: Methodology,
    checkpoints: MethodologyPassRaw['checkpoints'],
    nextStep: MethodologyNextStepView | null | undefined,
): MethodologyEvaluation {
    return evaluateMethodology({
        view: {
            callType: 'presentation',
            sections: [],
            score: 8,
            ...(nextStep !== undefined ? { nextStep } : {}),
        },
        methodology,
        pass: { checkpoints, spirals: null },
        coreCaps: CORE_CAPS,
        norms: {},
    });
}

describe('случай 5813: «демонстрация не назначена» при шаге-показе со временем', () => {
    const run = (facts: MethodologyCheckpointFacts | undefined) =>
        evaluate(
            methodologyWith(facts),
            answers({ [DEMO]: 'missed' }),
            STEP_5813,
        );

    it('без поля facts — как раньше: пункт пропущен, главный прокол — он', () => {
        const before = run(undefined);
        expect(pointOf(before, DEMO)).toMatchObject({ status: 'missed' });
        expect(pointOf(before, DEMO)?.disputed).toBeUndefined();
        expect(before.methodology?.goal?.mainFailure?.criterion).toBe(DEMO);
        expect(
            before.methodology?.goal?.levels.find(level => level.code === 'min')
                ?.achieved,
        ).toBe(false);
    });

    it('confirm из трёх условий — спор facts_conflict, сырой статус «пропущен»', () => {
        const result = run(CONFIRM_5813);
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'missed',
            disputed: true,
            disputeReasons: ['facts_conflict'],
        });
        expect(result.methodology?.checkpointsDisputed).toBe(1);
    });

    it('критерий цели — не определить, главный прокол — не этот пункт, «не достигнута» не из-за него', () => {
        const goal = run(CONFIRM_5813).methodology?.goal;
        const criteria = goal?.levels.flatMap(level => level.criteria) ?? [];
        expect(
            criteria
                .filter(criterion => criterion.checkpoint === DEMO)
                .map(criterion => criterion.met),
        ).toEqual([null, null]);
        expect(goal?.mainFailure?.criterion).not.toBe(DEMO);
        expect(goal?.levels.map(level => level.achieved)).toEqual([null, null]);
    });

    it('не засчитывается и не штрафует: выполнено и применимо — без пункта', () => {
        const before = run(undefined).methodology;
        const after = run(CONFIRM_5813).methodology;
        expect(before?.checkpointsTotal).toBe(6);
        expect(after?.checkpointsTotal).toBe(4);
        expect(after?.checkpointsDone).toBe(4);
    });

    it('правило от спорного пункта — «не оценено из-за спорного пункта»', () => {
        expect(pointOf(run(CONFIRM_5813), 'pres.goal_max')).toMatchObject({
            status: 'not_applicable',
            dependsOnDisputed: true,
        });
    });
});

describe('facts_conflict: прочие случаи', () => {
    it('deny при «выполнен» — спор; сырой статус «выполнен»', () => {
        const result = evaluate(
            methodologyWith({
                deny: [{ op: 'is', field: 'nextStepSet', value: false }],
            }),
            answers(),
            { set: false },
        );
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'done',
            disputed: true,
            disputeReasons: ['facts_conflict'],
        });
        expect(result.methodology?.goal?.levels[1].criteria[0].met).toBeNull();
    });

    it('confirm при «выполнен» — спора нет (факты согласны с моделью)', () => {
        const result = evaluate(
            methodologyWith(CONFIRM_5813),
            answers(),
            STEP_5813,
        );
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
        expect(result.methodology?.goal?.achieved).toBe('max');
    });

    it('deny при «пропущен» — спора нет (факты согласны с моделью)', () => {
        const result = evaluate(
            methodologyWith({
                deny: [{ op: 'is', field: 'nextStepSet', value: false }],
            }),
            answers({ [DEMO]: 'missed' }),
            { set: false },
        );
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
        expect(result.methodology?.goal?.mainFailure?.criterion).toBe(DEMO);
    });

    it('неизвестный факт (шага в разборе нет) — спора нет', () => {
        const result = evaluate(
            methodologyWith(CONFIRM_5813),
            answers({ [DEMO]: 'missed' }),
            undefined,
        );
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
        expect(result.methodology?.goal?.mainFailure?.criterion).toBe(DEMO);
    });

    it('условие не выполнено (шаг без даты и времени) — спора нет', () => {
        const result = evaluate(
            methodologyWith(CONFIRM_5813),
            answers({ [DEMO]: 'missed' }),
            { ...STEP_5813, time: null },
        );
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
    });

    it('«не применимо» не трогается', () => {
        const result = evaluate(
            methodologyWith(CONFIRM_5813),
            answers({ [DEMO]: 'not_applicable' }),
            STEP_5813,
        );
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'not_applicable',
        });
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
    });

    it('прежняя причина спора у «выполнен» сохраняется, facts_conflict — после неё', () => {
        const result = evaluateMethodology({
            view: {
                callType: 'presentation',
                sections: [],
                nextStep: { set: false },
            },
            methodology: methodologyWith({
                deny: [{ op: 'is', field: 'nextStepSet', value: false }],
            }),
            pass: { checkpoints: answers(), spirals: null },
            coreCaps: CORE_CAPS,
            norms: {},
            verification: { disputes: { [DEMO]: ['quote_not_found'] } },
        });
        expect(pointOf(result, DEMO)?.disputeReasons).toEqual([
            'quote_not_found',
            'facts_conflict',
        ]);
    });
});

describe('factsListHolds / contradictsFacts', () => {
    it('пустой или не заданный список не срабатывает', () => {
        expect(factsListHolds(undefined, { nextStepSet: true })).toBe(false);
        expect(factsListHolds([], { nextStepSet: true })).toBe(false);
    });

    it('empty по неизвестному факту не срабатывает (факт должен быть известен)', () => {
        const conditions = [
            { op: 'empty' as const, field: 'nextStepKind' as const },
        ];
        expect(factsListHolds(conditions, {})).toBe(false);
        expect(factsListHolds(conditions, { nextStepKind: null })).toBe(true);
    });

    it('условие по статусу пункта не срабатывает никогда', () => {
        expect(
            factsListHolds([{ op: 'checkpoint_done', checkpoint: DEMO }], {
                nextStepSet: true,
            }),
        ).toBe(false);
    });

    it('«не применимо» — спора нет при любых фактах', () => {
        expect(
            contradictsFacts({ facts: CONFIRM_5813 }, 'not_applicable', {
                nextStepSet: true,
                nextStepKind: 'presentation',
                nextStepHasWhen: true,
            }),
        ).toBe(false);
    });
});
