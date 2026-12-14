import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import { factsVerdict } from '../methodology-facts-decision';
import type { MethodologyCheckpointFacts } from '../methodology-facts.types';
import type {
    MethodologyAnalysisView,
    MethodologyEvaluation,
    MethodologyNextStepView,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type {
    CheckpointStatus,
    Methodology,
    MethodologyCheckpoint,
} from '../methodology.types';
import type { CheckpointDisputes } from '../methodology-verify.types';
import { parseMethodology } from '../methodology.validator';
import { CHECKPOINTS, GOAL } from './methodology-goal.fixture';
import {
    answer,
    pointOf,
    unstableAnswer,
} from './methodology-stability.fixture';

/**
 * Спор вердикта с фактами решают факты (`facts.decide`, прод 14.12.2026,
 * garantservisvoronezh, звонок 6527): клиент от показа отказался, созвон
 * после КП в 15:00 — модель ставит «Назначил демонстрацию» — «выполнен» по
 * реплике «в пятнадцать позвоню», блок цели пишет «Цель достигнута». С
 * `decide` пункт «пропущен», цель — «не достигнута».
 */

const DEMO = 'pres.demo_agreed';

/** Условия пункта на проде: показ назначен со временем / показа нет и не будет. */
const LISTS: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
        { op: 'not_empty', field: 'nextStepTime' },
    ],
    deny: [
        { op: 'is', field: 'presentationDone', value: false },
        { op: 'not', field: 'nextStepKind', value: 'presentation' },
    ],
};
const DECIDE: MethodologyCheckpointFacts = { ...LISTS, decide: true };

/** Звонок 6527: созвон после КП в 15:00, показа не было. */
const CALLBACK_6527: MethodologyNextStepView = {
    set: true,
    kind: 'callback',
    date: '14.12.2026',
    time: '15:00',
};
/** Звонок 5813: показ системы с часу до двух. */
const DEMO_5813: MethodologyNextStepView = {
    set: true,
    kind: 'presentation',
    date: null,
    time: 'с часу до двух',
};

function methodologyWith(
    facts: MethodologyCheckpointFacts | undefined,
    over: Partial<MethodologyCheckpoint> = {},
): Methodology {
    return {
        code: 'goal',
        title: 'Цель',
        version: '1.0.0',
        types: ['presentation'],
        principles: [],
        checkpoints: CHECKPOINTS.map(
            (checkpoint): MethodologyCheckpoint =>
                checkpoint.code === DEMO
                    ? {
                          ...checkpoint,
                          ...(facts !== undefined ? { facts } : {}),
                          ...over,
                      }
                    : checkpoint,
        ),
        caps: [],
        spirals: { enabled: false, minFull: 0, types: [] },
        goals: [GOAL],
    };
}

type Answers = MethodologyPassRaw['checkpoints'];

/** Ответы модели: всё выполнено, ошибки не было; `demo` — ответ по пункту. */
function answers(demo: Answers[number]): Answers {
    const base: Record<string, CheckpointStatus> = {
        'pres.needs': 'done',
        'pres.price_early': 'missed',
        'pres.decision_maker': 'done',
        'pres.client_ready': 'done',
        'pres.summary': 'done',
    };
    return [
        ...Object.entries(base).map(([code, status]) => answer(code, status)),
        demo,
    ];
}

interface Run {
    facts: MethodologyCheckpointFacts | undefined;
    demo: Answers[number];
    view?: Partial<MethodologyAnalysisView>;
    disputes?: CheckpointDisputes;
    over?: Partial<MethodologyCheckpoint>;
}

function evaluate(run: Run): MethodologyEvaluation {
    return evaluateMethodology({
        view: {
            callType: 'presentation',
            sections: [],
            score: 8,
            presentationDone: false,
            nextStep: CALLBACK_6527,
            ...run.view,
        },
        methodology: methodologyWith(run.facts, run.over),
        pass: { checkpoints: answers(run.demo), spirals: null },
        coreCaps: CORE_CAPS,
        norms: {},
        ...(run.disputes !== undefined
            ? { verification: { disputes: run.disputes } }
            : {}),
    });
}

const minLevel = (evaluation: MethodologyEvaluation) =>
    evaluation.methodology?.goal?.levels.find(level => level.code === 'min');

describe('случай 6527: «демонстрация назначена» при созвоне после КП', () => {
    const done = answer(DEMO, 'done', { quote: 'в пятнадцать позвоню' });

    it('без decide — как раньше: «выполнен» спорно, цель не определить', () => {
        const result = evaluate({ facts: LISTS, demo: done });
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'done',
            disputed: true,
            disputeReasons: ['facts_conflict'],
        });
        expect(pointOf(result, DEMO)?.factsDecided).toBeUndefined();
        expect(minLevel(result)?.achieved).toBeNull();
    });

    it('с decide — «пропущен» по фактам, без спора; цитата модели остаётся', () => {
        const result = evaluate({ facts: DECIDE, demo: done });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({
            status: 'missed',
            factsDecided: true,
            quote: 'в пятнадцать позвоню',
        });
        expect(point?.disputed).toBeUndefined();
        expect(point?.disputeReasons).toBeUndefined();
        expect(result.methodology?.checkpointsDisputed ?? 0).toBe(0);
    });

    it('цель-минимум не достигнута, главный прокол — этот пункт', () => {
        const goal = evaluate({ facts: DECIDE, demo: done }).methodology?.goal;
        expect(goal?.levels.find(level => level.code === 'min')?.achieved).toBe(
            false,
        );
        expect(goal?.mainFailure).toMatchObject({
            criterion: DEMO,
            text: 'Не договорился о демонстрации',
        });
    });

    it('неустойчивый «выполнен» — тоже «пропущен», неустойчивость снята', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: unstableAnswer(DEMO, 'done', { done: 2, missed: 1 }),
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({ status: 'missed', factsDecided: true });
        expect(point?.unstable).toBeUndefined();
        expect(minLevel(result)?.achieved).toBe(false);
    });

    it('«пропущен» модели совпал с фактами — пункт не тронут', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'missed'),
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({ status: 'missed' });
        expect(point?.factsDecided).toBeUndefined();
    });
});

describe('случай 5813: «пропущен» при шаге-показе со временем', () => {
    const view = { nextStep: DEMO_5813 };

    it('с decide — «выполнен» по фактам, цитата пропуска убрана, цель достигнута', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'missed', { quote: 'тогда вас наберу' }),
            view,
        });
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'done',
            factsDecided: true,
            quote: null,
        });
        expect(pointOf(result, DEMO)?.disputed).toBeUndefined();
        expect(minLevel(result)?.achieved).toBe(true);
    });

    it('«выполнен» с ненайденной цитатой — спор снят, цитата убрана', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'done', { quote: 'выдуманная реплика' }),
            view,
            disputes: { [DEMO]: ['quote_not_found'] },
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({
            status: 'done',
            factsDecided: true,
            quote: null,
        });
        expect(point?.disputed).toBeUndefined();
    });

    it('«выполнен» без спора совпал с фактами — пункт не тронут, цитата на месте', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'done', { quote: 'с часу до двух наберу' }),
            view,
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({
            status: 'done',
            quote: 'с часу до двух наберу',
        });
        expect(point?.factsDecided).toBeUndefined();
    });
});

describe('facts.decide: когда факты не решают', () => {
    const done = answer(DEMO, 'done');

    it('ни один список не сработал (показ без времени) — ответ модели как есть', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: done,
            view: {
                nextStep: { set: true, kind: 'presentation', date: 'в среду' },
            },
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({ status: 'done' });
        expect(point?.factsDecided).toBeUndefined();
        expect(point?.disputed).toBeUndefined();
    });

    it('показ состоялся в этом разговоре — deny не срабатывает', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: done,
            view: { presentationDone: true },
        });
        expect(pointOf(result, DEMO)).toMatchObject({ status: 'done' });
        expect(pointOf(result, DEMO)?.factsDecided).toBeUndefined();
    });

    it('факт неизвестен (следующего шага в разборе нет) — ответ модели как есть', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: done,
            view: { nextStep: undefined },
        });
        expect(pointOf(result, DEMO)).toMatchObject({ status: 'done' });
        expect(pointOf(result, DEMO)?.factsDecided).toBeUndefined();
    });

    it('«не применимо» модели факты не трогают', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'not_applicable'),
        });
        const point = pointOf(result, DEMO);
        expect(point).toMatchObject({ status: 'not_applicable' });
        expect(point?.factsDecided).toBeUndefined();
    });

    it('сработали оба списка (конфиг противоречит себе) — решения нет', () => {
        const both: MethodologyCheckpointFacts = {
            confirm: [{ op: 'is', field: 'nextStepSet', value: true }],
            deny: [{ op: 'is', field: 'presentationDone', value: false }],
            decide: true,
        };
        expect(
            factsVerdict(
                { facts: both },
                { nextStepSet: true, presentationDone: false },
            ),
        ).toBeNull();
    });
});

describe('facts.decide и остальные шаги расчёта', () => {
    it('обрыв связи: «пропущен» по фактам у пункта о конце разговора — «не применимо»', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'done'),
            view: { connectionLost: true },
            over: { ending: true },
        });
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'not_applicable',
            factsDecided: true,
        });
        expect(minLevel(result)?.achieved).toBeNull();
    });

    it('условие применимости работает после решения: «пропущен» по фактам → «не применимо»', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'done'),
            over: { applicable: { notWhenDone: ['pres.needs'] } },
        });
        expect(pointOf(result, DEMO)).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
    });

    it('правило от решённого пункта считается, а не «зависит от спорного»', () => {
        const result = evaluate({
            facts: DECIDE,
            demo: answer(DEMO, 'done'),
        });
        const rule = pointOf(result, 'pres.goal_max');
        expect(rule).toMatchObject({ status: 'missed' });
        expect(rule?.dependsOnDisputed).toBeUndefined();
    });
});

describe('валидатор: facts.decide', () => {
    const config = (facts: Record<string, unknown>) => ({
        code: 'facts-decide',
        title: 'Факты решают',
        version: '1.0.0',
        types: ['presentation'],
        checkpoints: [
            {
                code: DEMO,
                title: 'Назначил демонстрацию',
                types: ['presentation'],
                evidence: 'quote',
                mandatory: true,
                facts,
            },
        ],
    });

    it('decide: true сохраняется вместе со списками', () => {
        const parsed = parseMethodology(config({ ...LISTS, decide: true }));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.checkpoints[0].facts).toEqual(DECIDE);
    });

    it('decide: false и null — ключа в конфиге нет', () => {
        for (const decide of [false, null]) {
            const parsed = parseMethodology(config({ ...LISTS, decide }));
            expect(parsed.ok).toBe(true);
            if (!parsed.ok) continue;
            expect(parsed.value.checkpoints[0].facts).toEqual(LISTS);
        }
    });

    it('decide не boolean — ошибка с путём', () => {
        const parsed = parseMethodology(config({ ...LISTS, decide: 'да' }));
        expect(parsed.ok).toBe(false);
        if (parsed.ok) return;
        expect(parsed.errors).toEqual([
            'checkpoints[0].facts.decide: укажите true или false',
        ]);
    });

    it('decide без списков — ошибка: решать нечем', () => {
        const parsed = parseMethodology(config({ decide: true }));
        expect(parsed.ok).toBe(false);
    });
});
