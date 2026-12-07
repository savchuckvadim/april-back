import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type { MethodologyCheckpointFacts } from '../methodology-facts.types';
import type { MethodologyGoal } from '../methodology-goal.types';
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
import type { CheckpointDisputes } from '../methodology-verify.types';

/**
 * Цель холодного звонка для снятия спора фактами (07.12.2026,
 * garantservisvoronezh): максимум — «назначил демонстрацию на день и
 * время», минимум — «клиент согласился посмотреть систему». Договорённость
 * складывается из нескольких реплик, а цитата одна — проверка цитат даёт
 * quote_not_proving; структурно же следующий шаг — показ со временем.
 */

export const DEMO_SET = 'cold.demo_set';
export const CLIENT_AGREED = 'cold.client_agreed';
export const INTRO = 'cold.intro';

/** Шаг назначен, вид — показ, время названо. */
export const DEMO_CONFIRM: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
        { op: 'is', field: 'nextStepHasWhen', value: true },
    ],
};

/** Шаг назначен, вид — показ. */
export const AGREED_CONFIRM: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
    ],
};

/** «В среду, в первой половине дня»: показ со временем. */
export const STEP_DEMO: MethodologyNextStepView = {
    set: true,
    kind: 'presentation',
    date: 'в среду',
    time: 'в первой половине дня',
};

const point = (
    code: string,
    title: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title,
    types: ['cold'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

export const COLD_GOAL: MethodologyGoal = {
    types: ['cold'],
    title: 'Цель холодного звонка',
    levels: [
        { code: 'max', title: 'Цель-максимум', checkpoint: DEMO_SET },
        { code: 'min', title: 'Цель-минимум', checkpoint: CLIENT_AGREED },
    ],
};

/** Методика с целью; `facts` — поля пунктов по коду (нет — без поля). */
export function coldMethodology(
    facts: Readonly<Record<string, MethodologyCheckpointFacts>> = {
        [DEMO_SET]: DEMO_CONFIRM,
        [CLIENT_AGREED]: AGREED_CONFIRM,
    },
): Methodology {
    const checkpoints = [
        point(INTRO, 'Представился и назвал компанию'),
        point(DEMO_SET, 'Назначил демонстрацию на конкретные день и время'),
        point(CLIENT_AGREED, 'Клиент согласился посмотреть систему', {
            subject: 'client',
        }),
    ].map(
        (checkpoint): MethodologyCheckpoint =>
            facts[checkpoint.code] !== undefined
                ? { ...checkpoint, facts: facts[checkpoint.code] }
                : checkpoint,
    );
    return {
        code: 'cold-goal',
        title: 'От цели',
        version: '1.0.0',
        types: ['cold'],
        principles: [],
        checkpoints,
        caps: [],
        spirals: { enabled: false, minFull: 0, types: [] },
        goals: [COLD_GOAL],
    };
}

/** Ответ модели: всё «выполнен» с цитатой; `over` — поправки статусов. */
export function coldPass(
    over: Record<string, CheckpointStatus> = {},
): MethodologyPassRaw {
    const statuses: Record<string, CheckpointStatus> = {
        [INTRO]: 'done',
        [DEMO_SET]: 'done',
        [CLIENT_AGREED]: 'done',
        ...over,
    };
    return {
        checkpoints: Object.entries(statuses).map(([code, status]) => ({
            code,
            status,
            quote: status === 'done' ? `цитата ${code}` : null,
            startSec: null,
            endSec: null,
        })),
        spirals: null,
    };
}

/** Споры проверки цитат: оба пункта цели — «цитата не доказывает пункт». */
export const NOT_PROVING: CheckpointDisputes = {
    [DEMO_SET]: ['quote_not_proving'],
    [CLIENT_AGREED]: ['quote_not_proving'],
};

export interface ColdRun {
    methodology?: Methodology;
    pass?: MethodologyPassRaw;
    nextStep?: MethodologyNextStepView | null;
    disputes?: CheckpointDisputes;
    quotesUnchecked?: string[];
}

/** Расчёт методики тем же evaluateMethodology, что у разбора. */
export function evaluateCold(run: ColdRun = {}): MethodologyEvaluation {
    const nextStep = 'nextStep' in run ? run.nextStep : STEP_DEMO;
    return evaluateMethodology({
        view: {
            callType: 'cold',
            sections: [],
            score: 7,
            ...(nextStep !== undefined ? { nextStep } : {}),
        },
        methodology: run.methodology ?? coldMethodology(),
        pass: run.pass ?? coldPass(),
        coreCaps: CORE_CAPS,
        norms: {},
        verification: {
            disputes: run.disputes ?? NOT_PROVING,
            ...(run.quotesUnchecked !== undefined
                ? { quotesUnchecked: run.quotesUnchecked }
                : {}),
        },
    });
}

export const pointOf = (evaluation: MethodologyEvaluation, code: string) =>
    evaluation.methodology?.checkpoints.find(item => item.code === code);
