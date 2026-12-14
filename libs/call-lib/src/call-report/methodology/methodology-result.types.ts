import type { CallReportSectionCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    CheckpointKind,
    CheckpointStatus,
    CheckpointSubject,
    Methodology,
    MethodologyCap,
    MethodologyCapTarget,
} from './methodology.types';
import type { MethodologyNorms } from './methodology-condition';
import type { CheckpointFactsResultFields } from './methodology-facts.types';
import type { MethodologyGoalOutcome } from './methodology-goal.types';
import type {
    CheckpointStabilityResultFields,
    CheckpointVoteFields,
} from './methodology-stability.types';
import type {
    CheckpointDisputeReason,
    MethodologyVerification,
} from './methodology-verify.types';

/**
 * Результаты методики в разборе звонка и срез разбора, по которому они
 * считаются. Типы независимы от DTO приложения: конвейер и Agent API
 * приводят свой разбор к `MethodologyAnalysisView`.
 */

/** Откуда статус пункта: ответ модели или правило кода по фактам. */
export const CHECKPOINT_SOURCES = ['model', 'rule'] as const;
export type CheckpointSource = (typeof CHECKPOINT_SOURCES)[number];

/**
 * Итог пункта методики в разборе; взаимоисключение, применимость и
 * голосование — methodology-stability.types, статус по фактам разбора —
 * methodology-facts.types.
 */
export interface CheckpointResult
    extends CheckpointStabilityResultFields,
        CheckpointFactsResultFields {
    code: string;
    /** Формулировка пункта — менеджер видит её дословно. */
    title: string;
    status: CheckpointStatus;
    mandatory: boolean;
    source: CheckpointSource;
    quote: string | null;
    startSec: number | null;
    endSec: number | null;
    /**
     * Вид пункта; есть только у ошибки (`error`: done — ошибка была,
     * missed — не было). Нет — проверка, как у прежних разборов.
     */
    kind?: CheckpointKind;
    /** Чьи слова в цитате; есть только у пункта о клиенте (`client`). */
    subject?: CheckpointSubject;
    /**
     * Пункт не проверен из-за сбоя: запрос его группы к модели не удался
     * (режим групп). Статус — not_applicable, но показывается «не
     * проверено из-за сбоя», а не «не относится к звонку». Нет — проверен.
     */
    unchecked?: true;
    /**
     * Вердикт «выполнен» ненадёжен (проверка `verify` методики): статус
     * хранится сырым (done), но пункт — «не знаем»: не засчитывается и не
     * штрафует (ни в выполненных, ни в применимых; условия и ограничители
     * на нём не срабатывают). Нет — вердикт не оспорен.
     */
    disputed?: true;
    /** Почему спорно; есть только вместе с `disputed`. */
    disputeReasons?: CheckpointDisputeReason[];
    /**
     * Пункт-правило не оценён: его условие — спорный пункт (или правило,
     * не оценённое из-за спорного). Статус not_applicable, в счёт не
     * входит, но показывается «не оценено: зависит от спорного пункта», а
     * не «не относится к звонку». Нет — оценён.
     */
    dependsOnDisputed?: true;
    /**
     * Код группы пункта; есть только у пункта с `group` в конфиге и только
     * у методики с раскладкой (methodologyHasLayout).
     */
    group?: string;
    /** Бейдж пункта из конфига; есть на тех же условиях, что `group`. */
    badge?: string;
}

/** Виток спирали презентации: потребность → свойство → связка → выгода → вопрос. */
export interface SpiralResult {
    need: string | null;
    feature: string | null;
    link: string | null;
    benefit: string | null;
    question: string | null;
    clientAnswer: string | null;
    /** Все пять звеньев заполнены — считает код, не модель. */
    full: boolean;
}

/** Шкала продвижения сделки по звонку (раздел 7.1 материалов). */
export const DEAL_PROGRESS_MIN = 1;
export const DEAL_PROGRESS_MAX = 5;

export interface DealProgressResult {
    score: number;
    before: string;
    after: string;
    why: string;
    whyNotHigher: string;
}

/** Сработавший ограничитель: условие выполнено; applied — оценка срезана. */
export interface CapTriggered {
    code: string;
    title: string;
    target: MethodologyCapTarget;
    max: number;
    /** Оценка до среза; null — оценивать было нечего (раздел без оценки). */
    before: number | null;
    after: number | null;
    applied: boolean;
}

export interface MethodologyOutcome {
    code: string;
    version: string;
    title: string;
    checkpoints: CheckpointResult[];
    /** Обязательные выполненные / обязательные применимые (без пунктов-ошибок). */
    checkpointsDone: number;
    checkpointsTotal: number;
    /**
     * Обязательных ошибок допущено (статус done); есть, только когда у
     * типа звонка есть пункты-ошибки.
     */
    errorsFound?: number;
    /** Обязательных ошибок проверено (done или missed, без «неприменимо»). */
    errorsChecked?: number;
    /**
     * Режим групп: коды групп пунктов (и `spirals`), чей запрос к модели не
     * удался, — их пункты «не применимо»; нет — всё проверено или режим
     * одного запроса.
     */
    groupsUnchecked?: string[];
    /**
     * Сколько пунктов «спорно» (любого вида, обязательных и нет); есть,
     * только когда такие пункты есть.
     */
    checkpointsDisputed?: number;
    /**
     * Сколько пунктов неустойчивы — ответы модели разошлись (любого вида,
     * обязательных и нет); есть, только когда такие пункты есть.
     */
    checkpointsUnstable?: number;
    /**
     * Проверка вердиктов (`verify`): коды пунктов, чью цитату проверить не
     * удалось, — спорными они не помечены: короткая или неразличимая
     * цитата без дословного вхождения в расшифровку, запрос проверки
     * моделью не удался или модель по пункту не ответила. Нет — всё
     * проверено или проверки не было.
     */
    quotesUnchecked?: string[];
    /** null — спирали для этого типа не считались. */
    spirals: SpiralResult[] | null;
    spiralsFull: number | null;
    /** Минимум полных витков по методике для этого типа; null — спирали не считались. */
    spiralsMinFull: number | null;
    /** Названия групп, чьи пункты вошли в итог; нет названий — поля нет. */
    groupTitles?: Record<string, string>;
    /** Блок цели; есть, только когда у типа звонка заведена цель. */
    goal?: MethodologyGoalOutcome;
}

export interface MethodologySectionView {
    section: CallReportSectionCode;
    relevance: number;
    score?: number;
}

export interface MethodologyNextStepView {
    set: boolean;
    date?: string | null;
    time?: string | null;
    goal?: string | null;
    clientAction?: string | null;
    managerAction?: string | null;
    /** Вид шага (CALL_REPORT_NEXT_STEP_KINDS); нет или null — не задан. */
    kind?: string | null;
}

export interface MethodologyHvostView {
    desire?: boolean | null;
    offered?: boolean | null;
    priceReaction?: boolean | null;
    decisionProcess?: boolean | null;
    decisionWay?: boolean | null;
}

/** Срез разбора для методики: только поля, нужные фактам и ограничителям. */
export interface MethodologyAnalysisView {
    callType: string | null;
    sections: MethodologySectionView[];
    score?: number;
    needsFound?: boolean;
    needs?: string[];
    presentationDone?: boolean;
    priceDiscussed?: boolean;
    productive?: boolean;
    nextStep?: MethodologyNextStepView | null;
    talkRatioPct?: number | null;
    questionsCount?: number | null;
    interlocutorRole?: string | null;
    specialist?: string | null;
    hvostSteps?: MethodologyHvostView | null;
    dealProgress?: DealProgressResult | null;
    /**
     * Разговор прерван (isCallCutShort): обрыв связи (исход или сбой) или
     * клиент закончил разговор по своим обстоятельствам; нет — признак не
     * передан. Имя поля прежнее — факт методики `connectionLost`.
     */
    connectionLost?: boolean;
}

/**
 * Сырой ответ прохода «методика» после разбора JSON модели. Сведённый
 * ответ трёх попыток (голосование) несёт у пункта `unstable` и `votes`.
 */
export interface MethodologyPassRaw {
    checkpoints: ({
        code: string;
        status: CheckpointStatus;
        quote: string | null;
        /**
         * Секунды со слов модели — в итог пункта не идут: время ставит код
         * по цитате (methodology-checkpoint-times).
         */
        startSec: number | null;
        endSec: number | null;
    } & CheckpointVoteFields)[];
    /** null — спирали не запрашивались. */
    spirals: SpiralResult[] | null;
    /**
     * Режим групп: группы, чей запрос не удался (их пунктов в ответе нет);
     * нет — всё проверено или режим одного запроса.
     */
    groupsUnchecked?: string[];
}

export interface MethodologyEvaluationInput {
    view: MethodologyAnalysisView;
    /** Методика портала; null — разбор одним ядром (ограничители ядра всё равно считаются). */
    methodology: Methodology | null;
    pass: MethodologyPassRaw | null;
    coreCaps: readonly MethodologyCap[];
    norms: MethodologyNorms;
    /**
     * Итог проверки вердиктов (`verify` методики): спорные пункты не
     * считаются выполненными. Нет — проверки не было, расчёт прежний.
     */
    verification?: MethodologyVerification;
}

export interface MethodologyEvaluation {
    /** Разделы с оценками после ограничителей. */
    sections: MethodologySectionView[];
    /** Итоговая оценка после ограничителей. */
    score: number | undefined;
    capsTriggered: CapTriggered[];
    methodology: MethodologyOutcome | null;
}
