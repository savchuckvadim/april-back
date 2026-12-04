import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type {
    CheckpointResult,
    MethodologyEvaluation,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { CheckpointVotes } from '../methodology-stability.types';
import type {
    CheckpointStatus,
    Methodology,
    MethodologyCheckpoint,
} from '../methodology.types';
import type { CheckpointDisputes } from '../methodology-verify.types';

/**
 * Методика для взаимоисключения и применимости (04.12.2026): пункты
 * презентации, ошибки, условия применимости и правило от исключаемого
 * пункта. Расчёт — тем же evaluateMethodology, что у разбора.
 */

export const point = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

export const STABILITY_METHODOLOGY: Methodology = {
    code: 'stability',
    title: 'Устойчивость',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    checkpoints: [
        point('deal.decision', {
            excludedBy: ['deal.err.feedback', 'deal.err.other'],
        }),
        point('deal.err.feedback', {
            kind: 'error',
            title: 'Позвонил по обратной связи',
        }),
        point('deal.err.other', { kind: 'error', title: 'Другая ошибка' }),
        point('cold.agreed', { subject: 'client' }),
        point('cold.system', {
            applicable: {
                onlyWhenDone: ['cold.agreed'],
                requiredWhenDone: ['cold.agreed'],
            },
        }),
        point('deal.reach'),
        point('deal.next_date', {
            applicable: { notWhenDone: ['deal.reach'] },
        }),
        point('deal.kplus', { subject: 'client' }),
        point('deal.price_vs', {
            applicable: { requiredWhenDone: ['deal.kplus'] },
        }),
        point('deal.summary', {
            ending: true,
            applicable: { requiredWhenDone: ['cold.agreed'] },
        }),
        point('rule.decision', {
            evidence: 'fact',
            rule: [{ op: 'checkpoint_done', checkpoint: 'deal.decision' }],
        }),
        point('rule.system', {
            evidence: 'fact',
            rule: [{ op: 'checkpoint_missed', checkpoint: 'cold.system' }],
        }),
    ],
    caps: [],
    spirals: { enabled: false, minFull: 0, types: [] },
};

/** Ответ модели по пункту. */
export const answer = (
    code: string,
    status: CheckpointStatus,
    over: Partial<MethodologyPassRaw['checkpoints'][number]> = {},
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote: status === 'done' ? `цитата ${code}` : null,
    startSec: null,
    endSec: null,
    ...over,
});

/** Неустойчивый ответ по пункту: статус первой попытки и голоса. */
export const unstableAnswer = (
    code: string,
    status: CheckpointStatus,
    votes: CheckpointVotes,
): MethodologyPassRaw['checkpoints'][number] =>
    answer(code, status, { unstable: true, votes });

export interface StabilityRun {
    disputes?: CheckpointDisputes;
    quotesUnchecked?: string[];
    connectionLost?: boolean;
    methodology?: Methodology;
    /** Группы, чей запрос не удался (у пунктов фикстуры — группа default). */
    groupsUnchecked?: string[];
}

/** Методика фикстуры с дополнительными пунктами в конце. */
export const withPoints = (...extra: MethodologyCheckpoint[]): Methodology => ({
    ...STABILITY_METHODOLOGY,
    checkpoints: [...STABILITY_METHODOLOGY.checkpoints, ...extra],
});

export function evaluateStability(
    checkpoints: MethodologyPassRaw['checkpoints'],
    run: StabilityRun = {},
): MethodologyEvaluation {
    return evaluateMethodology({
        view: {
            callType: 'presentation',
            sections: [],
            score: 8,
            ...(run.connectionLost !== undefined
                ? { connectionLost: run.connectionLost }
                : {}),
        },
        methodology: run.methodology ?? STABILITY_METHODOLOGY,
        pass: {
            checkpoints,
            spirals: null,
            ...(run.groupsUnchecked !== undefined
                ? { groupsUnchecked: run.groupsUnchecked }
                : {}),
        },
        coreCaps: CORE_CAPS,
        norms: {},
        ...(run.disputes !== undefined || run.quotesUnchecked !== undefined
            ? {
                  verification: {
                      disputes: run.disputes ?? {},
                      ...(run.quotesUnchecked !== undefined
                          ? { quotesUnchecked: run.quotesUnchecked }
                          : {}),
                  },
              }
            : {}),
    });
}

/** Итог пункта по коду. */
export const pointOf = (
    evaluation: MethodologyEvaluation,
    code: string,
): CheckpointResult | undefined =>
    evaluation.methodology?.checkpoints.find(item => item.code === code);
