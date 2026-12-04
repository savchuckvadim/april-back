import { LlmUnavailableError } from '@lib/llm-gateway';
import { Semaphore } from '@lib/shared/lib/utils/semaphore.util';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import {
    isUsableGroupAnswer,
    mergeMethodologyGroupAnswers,
    type MethodologyGroupAnswer,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import { sumNullable } from './call-analysis-usage.util';
import type { MethodologyGroupsPassSpec } from './call-focus-methodology.util';
import type { WaveAttempt, WaveSettleDeps } from './call-focus-retry.util';

/**
 * Прогон прохода «методика» в режиме групп (01.12.2026): запросы групп и
 * спиралей идут к модели не больше трёх одновременно на звонок (общие
 * пределы поставщика держит шлюз — второго общего ограничителя нет),
 * ответы склеиваются в один ответ прохода той же формы, что у одного
 * запроса, расход токенов суммируется.
 *
 * Устойчивость (правка ревью 02.12.2026): сорвавшийся или вернувший мусор
 * запрос группы повторяется ОДИН раз. Не удался и повтор — проход не
 * падает: пункты группы «не проверены», код группы — в `groupsUnchecked`
 * ответа (разбор помечается неполным, догон переспросит проход), в журнале
 * предупреждение и не больше одной тревоги «не ответил никто» на проход.
 * Сорвались ВСЕ запросы — ошибка первого бросается: для волны разбора это
 * сбой прохода, как у одного запроса (повтор, неполный разбор, догон).
 * Чистая оркестровка без DI.
 */

/** Сколько запросов групп одного звонка идут к модели одновременно. */
export const METHODOLOGY_GROUP_PARALLEL = 3;

type Completion = VibecodeStructuredCompletionWithUsage;

/** Ответ прохода в режиме групп: склейка плюс ответы запросов для учёта расхода. */
export type MethodologyGroupsCompletion = Completion & {
    /** Удавшиеся вызовы групп (и повторы) — по ним расход по поставщикам. */
    parts: Completion[];
};

/** Запрос группы, не удавшийся и после повтора. */
export interface MethodologyGroupFailure {
    request: MethodologyPassRequest;
    error: unknown;
}

export interface MethodologyGroupsDeps {
    /**
     * Вызов модели на один запрос; ошибку бросает. Тревога «не ответил
     * никто» у запросов групп отложена — её решает settleFailures.
     */
    call(request: MethodologyPassRequest): Promise<Completion>;
    /**
     * Запросы, не удавшиеся и после повтора: журнал и не больше одной
     * тревоги на проход. `passFailed` — не удался ни один запрос, ошибка
     * первого бросается следом.
     */
    settleFailures(
        failures: readonly MethodologyGroupFailure[],
        passFailed: boolean,
    ): Promise<void>;
    warn(message: string): void;
}

/** Итог одного вызова запроса группы. */
type CallOutcome =
    | { ok: true; value: Completion }
    | { ok: false; error: unknown };

/** Сумма расхода вызовов: каждое поле — сумма известных значений. */
function sumUsage(parts: readonly Completion[]): Completion['usage'] {
    return {
        promptTokens: sumNullable(parts.map(part => part.usage.promptTokens)),
        completionTokens: sumNullable(
            parts.map(part => part.usage.completionTokens),
        ),
        totalTokens: sumNullable(parts.map(part => part.usage.totalTokens)),
    };
}

/**
 * Ответ прохода из нескольких вызовов: склеенный (или сведённый
 * голосованием) ответ, расход — сумма по вызовам, модель — первая
 * названная, вызовы — для учёта расхода по поставщикам.
 */
export function groupsCompletionOf(
    result: unknown,
    parts: Completion[],
): MethodologyGroupsCompletion {
    return {
        result,
        usage: sumUsage(parts),
        model:
            parts
                .map(part => part.model)
                .find((model): model is string => model !== null) ?? null,
        parts,
    };
}

/** Ответ запроса годится в склейку. */
const isUsable = (
    request: MethodologyPassRequest,
    outcome: CallOutcome,
): boolean =>
    outcome.ok &&
    isUsableGroupAnswer({ request, result: outcome.value.result });

/** Проход режима групп: запросы с пределом одновременности, повтор и склейка ответов. */
export async function runMethodologyGroups(
    pass: Pick<MethodologyGroupsPassSpec, 'label' | 'requests' | 'order'>,
    deps: MethodologyGroupsDeps,
): Promise<MethodologyGroupsCompletion> {
    const slots = new Semaphore(METHODOLOGY_GROUP_PARALLEL);
    const parts: Completion[] = [];
    const callOnce = async (
        request: MethodologyPassRequest,
    ): Promise<CallOutcome> => {
        try {
            const value = await slots.run(() => deps.call(request));
            // Расход — у каждого ответа, и у негодного: токены потрачены.
            parts.push(value);
            return { ok: true, value };
        } catch (error) {
            return { ok: false, error };
        }
    };
    const outcomes = await Promise.all(pass.requests.map(callOnce));
    const retry = pass.requests.flatMap((request, index) =>
        isUsable(request, outcomes[index]) ? [] : [index],
    );
    if (retry.length > 0) {
        deps.warn(
            `Проход «${pass.label}»: повтор групп ` +
                retry.map(index => pass.requests[index].group).join(', '),
        );
        const again = await Promise.all(
            retry.map(index => callOnce(pass.requests[index])),
        );
        retry.forEach((index, position) => {
            outcomes[index] = again[position];
        });
    }
    const failures = outcomes.flatMap((outcome, index) =>
        outcome.ok
            ? []
            : [{ request: pass.requests[index], error: outcome.error }],
    );
    if (failures.length > 0) {
        const passFailed = failures.length === pass.requests.length;
        await deps.settleFailures(failures, passFailed);
        if (passFailed) throw failures[0].error;
    }
    const answers: MethodologyGroupAnswer[] = outcomes.map(
        (outcome, index) => ({
            request: pass.requests[index],
            result: outcome.ok ? outcome.value.result : null,
        }),
    );
    const result = mergeMethodologyGroupAnswers(pass.order, answers);
    if (result.groupsUnchecked !== undefined) {
        deps.warn(
            `Проход «${pass.label}»: не проверены группы ${result.groupsUnchecked.join(', ')} ` +
                `из ${pass.requests.length} — их пункты «не проверено», разбор неполный`,
        );
    }
    return groupsCompletionOf(result, parts);
}

/** О каком проходе речь — для журнала и тревоги сбоев групп. */
export interface GroupFailureContext {
    label: string;
    schemaName: string;
    domain: string;
    /** Попытка прохода в волне разбора. */
    attempt: WaveAttempt;
}

/**
 * Сбои групп после повтора: каждый — в журнал, тревога «не ответил никто» —
 * одна на проход. Не удался весь проход на первой попытке волны — тревогу
 * отправит волна, когда решит, повторять ли проход; на повторе волна уже
 * не тревожит, поэтому тревожим здесь. Сбой самой тревоги исход не меняет.
 */
export async function settleGroupFailures(
    failures: readonly MethodologyGroupFailure[],
    passFailed: boolean,
    context: GroupFailureContext,
    deps: WaveSettleDeps,
): Promise<void> {
    for (const failure of failures) {
        const reason =
            failure.error instanceof Error
                ? failure.error.message
                : String(failure.error);
        deps.warn(
            `Запрос группы «${failure.request.group}» прохода «${context.label}» ` +
                `не выполнен (${context.domain}) и после повтора: ${reason}`,
        );
    }
    if (passFailed && context.attempt === 1) return;
    const exhausted = failures
        .map(failure => failure.error)
        .find(
            (error): error is LlmUnavailableError =>
                error instanceof LlmUnavailableError,
        );
    if (exhausted === undefined) return;
    try {
        await deps.reportExhausted(exhausted, {
            schemaName: context.schemaName,
            domain: context.domain,
        });
    } catch (error) {
        deps.warn(
            `Проход «${context.label}» (${context.domain}): тревога о сбое модели не отправлена — ` +
                (error instanceof Error ? error.message : String(error)),
        );
    }
}

/**
 * Вызовы модели, из которых собран ответ прохода: у режима групп — ответы
 * запросов (расход по поставщикам считается по каждому), иначе — он сам.
 */
export function methodologyCompletionsOf(
    response: Completion | null,
): Completion[] {
    if (response === null) return [];
    const parts = (response as Partial<MethodologyGroupsCompletion>).parts;
    return Array.isArray(parts) ? parts : [response];
}
