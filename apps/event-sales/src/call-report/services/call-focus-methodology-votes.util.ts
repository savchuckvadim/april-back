import {
    CHECKPOINT_GROUP_DEFAULT,
    CHECKPOINT_GROUP_SPIRALS,
    METHODOLOGY_PASS_VOTES_DEFAULT,
    methodologyPassVotesOf,
    type Methodology,
    type MethodologyOutcome,
    type MethodologyPassRaw,
    type MethodologyPassVotes,
} from '@lib/call-lib';
import { Semaphore } from '@lib/shared/lib/utils/semaphore.util';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import {
    isUsableGroupAnswer,
    mergeMethodologyGroupAnswers,
    type MethodologyGroupAnswer,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import {
    modelCheckpointsFor,
    parseMethodologyPass,
} from '../contracts/methodology-pass.contract';
import { voteMethodologyAnswers } from '../contracts/methodology-pass-votes.contract';
import {
    METHODOLOGY_GROUP_PARALLEL,
    groupsCompletionOf,
    type MethodologyGroupFailure,
    type MethodologyGroupsCompletion,
    type MethodologyGroupsDeps,
} from './call-focus-methodology-groups.util';
import type { MethodologyPassSpec } from './call-focus-methodology.util';

/**
 * Прогон прохода «методика» с голосованием (`passVotes: 3`, 04.12.2026):
 * каждый запрос прохода — вся методика в режиме single или запрос группы в
 * режиме groups — «место», на него делается три независимые попытки. Каждая
 * попытка — тот же путь, что без голосования: запрос → разбор ответа → один
 * повтор при сбое или мусоре. Попытка без годного ответа и после повтора —
 * «отсутствует». Ответы места сводятся большинством
 * (methodology-pass-votes.contract), дальше всё как без голосования: режим
 * групп склеивает ответы групп, сорвавшаяся группа — в `groupsUnchecked`.
 *
 * Все запросы идут через один ограничитель на звонок — не больше
 * METHODOLOGY_GROUP_PARALLEL одновременно: растёт только общее число
 * запросов. Запрос спиралей (режим групп) пунктов не несёт — голосовать в
 * нём не о чем, он идёт один раз, как раньше. Чистая оркестровка без DI.
 */

type Completion = VibecodeStructuredCompletionWithUsage;

/** Голосование прохода: попыток на каждый запрос пунктов. */
export type MethodologyPassVoteCount = Exclude<MethodologyPassVotes, 1>;

/** Голосование в описании прохода; нет поля — каждый запрос один раз, как раньше. */
export interface MethodologyPassVoting {
    votes?: MethodologyPassVoteCount;
}

/**
 * Проход с голосованием, если оно задано в конфиге (`passVotes: 3`) и в
 * проходе есть пункты для голосования (`order` — коды модельных пунктов
 * типа); иначе — проход как есть, без новых полей. Режиму single коды
 * нужны для разбора ответов попыток.
 */
export function withPassVotes<T extends MethodologyPassSpec>(
    methodology: Pick<Methodology, 'passVotes'>,
    order: readonly string[],
    pass: T,
): T {
    const votes = methodologyPassVotesOf(methodology);
    if (votes === 1 || order.length === 0) return pass;
    return pass.mode === 'single'
        ? { ...pass, votes, order: [...order] }
        : { ...pass, votes };
}

/**
 * Ответ прохода для расчёта методики: признаки голосования (`unstable`,
 * `votes`) — только у методики с голосованием (сведённый ответ или его
 * сохранённый проход, тег которого учитывает голосование); у прохода без
 * голосования они из ответа модели не принимаются.
 */
export function methodologyPassOf(
    methodology: Methodology,
    callType: string | null,
    passResult: unknown,
): MethodologyPassRaw | null {
    return parseMethodologyPass(
        passResult,
        modelCheckpointsFor(methodology, callType).map(
            checkpoint => checkpoint.code,
        ),
        methodologyPassVotesOf(methodology) !== METHODOLOGY_PASS_VOTES_DEFAULT,
    );
}

/**
 * Пометка журнала итога разбора «, неустойчивых N» — рядом со «спорных N»:
 * когда у методики включено голосование (и при нуле) или неустойчивые
 * пункты есть; иначе пусто — строка журнала прежняя.
 */
export function unstableLogNote(
    methodology: Pick<Methodology, 'passVotes'> | null,
    outcome: Pick<MethodologyOutcome, 'checkpointsUnstable'> | null,
): string {
    const unstable = outcome?.checkpointsUnstable ?? 0;
    const voting =
        methodology !== null &&
        methodologyPassVotesOf(methodology) !== METHODOLOGY_PASS_VOTES_DEFAULT;
    return voting || unstable > 0 ? `, неустойчивых ${unstable}` : '';
}

/** Итог одной попытки: годный разобранный ответ или ошибка последнего вызова. */
type AttemptOutcome =
    | { ok: true; answer: MethodologyPassRaw; result: unknown }
    | { ok: false; error: unknown; result?: unknown };

/** Место голосования: запрос и сколько на него попыток. */
interface VotePlace {
    request: MethodologyPassRequest;
    attempts: number;
}

/** Попыток на место: запрос спиралей — одна, запрос пунктов — `votes`. */
const placesOf = (
    requests: readonly MethodologyPassRequest[],
    votes: number,
): VotePlace[] =>
    requests.map(request => ({
        request,
        attempts: request.group === CHECKPOINT_GROUP_SPIRALS ? 1 : votes,
    }));

/** Места прохода: запросы групп или (single) один запрос всей методики. */
function votePlacesOf(pass: MethodologyPassSpec, votes: number): VotePlace[] {
    if (pass.mode === 'groups') return placesOf(pass.requests, votes);
    return placesOf(
        [
            {
                group: CHECKPOINT_GROUP_DEFAULT,
                codes: pass.order ?? [],
                prompt: pass.prompt,
                schema: pass.schema,
            },
        ],
        votes,
    );
}

/** Голосование не состоялось — в журнал, с кодом группы, без текстов разговора. */
const loneAnswerWarning = (
    pass: MethodologyPassSpec,
    request: MethodologyPassRequest,
): string =>
    `Проход «${pass.label}»` +
    (pass.mode === 'groups' ? `, группа «${request.group}»` : '') +
    ': голосование по методике не состоялось: из трёх ответов получен один';

/**
 * Проход с голосованием: попытки мест с общим пределом одновременности и
 * сведение. Попыток на место — `pass.votes` (нет — одна).
 */
export async function runMethodologyVotes(
    pass: MethodologyPassSpec,
    deps: MethodologyGroupsDeps,
): Promise<MethodologyGroupsCompletion> {
    const votes = pass.votes ?? METHODOLOGY_PASS_VOTES_DEFAULT;
    const slots = new Semaphore(METHODOLOGY_GROUP_PARALLEL);
    const parts: Completion[] = [];
    const callOnce = async (
        request: MethodologyPassRequest,
    ): Promise<AttemptOutcome> => {
        try {
            const value = await slots.run(() => deps.call(request));
            // Расход — у каждого ответа, и у негодного: токены потрачены.
            parts.push(value);
            const answer = isUsableGroupAnswer({
                request,
                result: value.result,
            })
                ? parseMethodologyPass(value.result, request.codes)
                : null;
            return answer === null
                ? { ok: false, error: null, result: value.result }
                : { ok: true, answer, result: value.result };
        } catch (error) {
            return { ok: false, error };
        }
    };
    const attempt = async (
        request: MethodologyPassRequest,
        index: number,
    ): Promise<AttemptOutcome> => {
        const first = await callOnce(request);
        if (first.ok) return first;
        deps.warn(
            `Проход «${pass.label}»: повтор попытки ${index + 1} запроса ${request.group}`,
        );
        return callOnce(request);
    };
    const places = votePlacesOf(pass, votes);
    const outcomes = await Promise.all(
        places.map(place =>
            Promise.all(
                Array.from({ length: place.attempts }, (_, index) =>
                    attempt(place.request, index),
                ),
            ),
        ),
    );
    return settleVotes(pass, places, outcomes, parts, deps);
}

/** Ответы мест → ответ прохода; сбои мест — журнал и тревога, как у групп. */
async function settleVotes(
    pass: MethodologyPassSpec,
    places: readonly VotePlace[],
    outcomes: readonly AttemptOutcome[][],
    parts: Completion[],
    deps: MethodologyGroupsDeps,
): Promise<MethodologyGroupsCompletion> {
    const answers: MethodologyGroupAnswer[] = [];
    const failures: MethodologyGroupFailure[] = [];
    places.forEach((place, index) => {
        const tries = outcomes[index];
        const answered = tries.flatMap(item => (item.ok ? [item.answer] : []));
        const failed = tries.find(
            (item): item is Extract<AttemptOutcome, { ok: false }> =>
                !item.ok && item.error !== null,
        );
        if (answered.length === 0 && failed !== undefined) {
            failures.push({ request: place.request, error: failed.error });
        }
        if (answered.length === 1 && place.attempts > 1) {
            deps.warn(loneAnswerWarning(pass, place.request));
        }
        // Спирали идут одной попыткой — их ответ берётся как есть.
        const result =
            place.attempts === 1
                ? (tries[0].result ?? null)
                : voteMethodologyAnswers(answered);
        answers.push({ request: place.request, result });
    });
    if (failures.length > 0) {
        const passFailed = failures.length === places.length;
        await deps.settleFailures(failures, passFailed);
        if (passFailed) throw failures[0].error;
    }
    if (pass.mode === 'single') {
        // Ни одного годного ответа (мусор) — как без голосования: ответ
        // первой попытки, его разберёт расчёт методики.
        return groupsCompletionOf(
            answers[0]?.result ?? outcomes[0]?.[0]?.result ?? null,
            parts,
        );
    }
    const result = mergeMethodologyGroupAnswers(pass.order, answers, true);
    if (result.groupsUnchecked !== undefined) {
        deps.warn(
            `Проход «${pass.label}»: не проверены группы ${result.groupsUnchecked.join(', ')} ` +
                `из ${places.length} — их пункты «не проверено», разбор неполный`,
        );
    }
    return groupsCompletionOf(result, parts);
}
