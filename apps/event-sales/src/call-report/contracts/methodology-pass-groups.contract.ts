import {
    CHECKPOINT_GROUP_SPIRALS,
    checkpointGroupOf,
    type Methodology,
    type MethodologyCheckpoint,
    type MethodologyPassRaw,
} from '@lib/call-lib';
import {
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
    modelCheckpointsFor,
    parseMethodologyPass,
    spiralsEnabledFor,
    type MethodologyPassScope,
} from './methodology-pass.contract';

/**
 * Режим групп прохода «методика» (`passMode: 'groups'`, 01.12.2026): 21
 * пункт одним запросом судились заметно хуже, чем те же пункты тремя
 * запросами по 6–10. Пункты типа звонка, которые спрашиваются у модели
 * (без правила кода), делятся по `group` в порядке конфига (без группы —
 * группа `default`); каждая группа — отдельный запрос с той же
 * расшифровкой и теми же общими правилами, спирали — своим запросом.
 * Ответы склеиваются в один ответ прохода в порядке конфига. Чистые
 * функции: вызывает модель сервис (call-focus-methodology-groups.util).
 */

/** Один запрос режима групп. */
export interface MethodologyPassRequest {
    /** Код группы пунктов или CHECKPOINT_GROUP_SPIRALS — запрос спиралей. */
    group: string;
    /** Коды пунктов запроса в порядке конфига; у запроса спиралей — пусто. */
    codes: string[];
    prompt: string;
    schema: Record<string, unknown>;
}

/** Группа пунктов типа звонка. */
export interface MethodologyCheckpointGroup {
    group: string;
    checkpoints: MethodologyCheckpoint[];
}

/** Группы модельных пунктов типа звонка в порядке первого появления в конфиге. */
export function methodologyGroupsFor(
    methodology: Methodology,
    callType: string | null,
): MethodologyCheckpointGroup[] {
    const groups = new Map<string, MethodologyCheckpoint[]>();
    for (const checkpoint of modelCheckpointsFor(methodology, callType)) {
        const group = checkpointGroupOf(checkpoint);
        groups.set(group, [...(groups.get(group) ?? []), checkpoint]);
    }
    return [...groups].map(([group, checkpoints]) => ({
        group,
        checkpoints,
    }));
}

function requestOf(
    methodology: Methodology,
    callType: string | null,
    group: string,
    scope: MethodologyPassScope,
): MethodologyPassRequest | null {
    const schema = buildMethodologyPassSchema(methodology, callType, scope);
    if (schema === null) return null;
    return {
        group,
        codes: scope.checkpoints.map(checkpoint => checkpoint.code),
        prompt: buildMethodologyPassPrompt(methodology, callType, scope),
        schema,
    };
}

/**
 * Запросы режима групп для типа звонка: по одному на группу пунктов и
 * один на спирали (если они считаются); спрашивать нечего — пусто.
 */
export function buildMethodologyGroupRequests(
    methodology: Methodology,
    callType: string | null,
): MethodologyPassRequest[] {
    const requests = methodologyGroupsFor(methodology, callType).map(
        ({ group, checkpoints }) =>
            requestOf(methodology, callType, group, {
                checkpoints,
                spirals: false,
            }),
    );
    if (spiralsEnabledFor(methodology, callType)) {
        requests.push(
            requestOf(methodology, callType, CHECKPOINT_GROUP_SPIRALS, {
                checkpoints: [],
                spirals: true,
            }),
        );
    }
    return requests.filter(
        (request): request is MethodologyPassRequest => request !== null,
    );
}

/** Ответ одного запроса группы; null — запрос не удался. */
export interface MethodologyGroupAnswer {
    request: MethodologyPassRequest;
    result: unknown;
}

/** Ответ запроса спиралей: `spirals: null` — показа не было (схема его допускает). */
const isNullSpirals = (result: unknown): boolean =>
    typeof result === 'object' &&
    result !== null &&
    (result as { spirals?: unknown }).spirals === null;

/**
 * Ответ годится: объект и в нём есть пункты группы (или спирали у запроса
 * спиралей). У запроса спиралей `spirals: null` — годный ответ и остаётся
 * null, ровно как в режиме одного запроса («спирали не считались»; правка
 * ревью 02.12.2026): не мусор (иначе разбор вечно неполный) и не пустой
 * список (иначе правила на спиралях судились бы иначе, чем в одном запросе).
 */
function usableAnswer(
    answer: MethodologyGroupAnswer,
    withVotes = false,
): MethodologyPassRaw | null {
    const parsed = parseMethodologyPass(
        answer.result,
        answer.request.codes,
        withVotes,
    );
    if (parsed === null) return null;
    if (answer.request.group === CHECKPOINT_GROUP_SPIRALS) {
        return parsed.spirals !== null || isNullSpirals(answer.result)
            ? parsed
            : null;
    }
    return parsed.checkpoints.length > 0 ? parsed : null;
}

/**
 * Ответ группы годится в склейку (объект, есть свои пункты или спирали):
 * негодный ответ запрос группы повторяет.
 */
export const isUsableGroupAnswer = (answer: MethodologyGroupAnswer): boolean =>
    usableAnswer(answer) !== null;

/**
 * В ответе прохода есть непроверенные группы — проход неполный: разбор
 * помечается недоделанным, ответ не сохраняется для повторного
 * использования (догон переспросит проход).
 */
export const hasUncheckedGroups = (result: unknown): boolean =>
    typeof result === 'object' &&
    result !== null &&
    Array.isArray((result as { groupsUnchecked?: unknown }).groupsUnchecked) &&
    (result as { groupsUnchecked: unknown[] }).groupsUnchecked.length > 0;

/**
 * Ответы групп → один ответ прохода той же формы, что у одного запроса:
 * пункты в порядке конфига (`order` — коды модельных пунктов типа),
 * спирали из запроса спиралей. Группа, чей запрос не удался или вернул
 * мусор (не объект, ни одного своего пункта, у спиралей — не список), —
 * в `groupsUnchecked`: её пунктов в ответе нет, итог поставит им «не
 * применимо». `withVotes` — ответы групп сведены голосованием: признаки
 * `unstable` и `votes` пунктов сохраняются; у ответов модели — нет.
 */
export function mergeMethodologyGroupAnswers(
    order: readonly string[],
    answers: readonly MethodologyGroupAnswer[],
    withVotes = false,
): MethodologyPassRaw {
    const byCode = new Map<string, MethodologyPassRaw['checkpoints'][number]>();
    const groupsUnchecked: string[] = [];
    let spirals: MethodologyPassRaw['spirals'] = null;
    for (const answer of answers) {
        const parsed = usableAnswer(answer, withVotes);
        if (parsed === null) {
            groupsUnchecked.push(answer.request.group);
            continue;
        }
        if (answer.request.group === CHECKPOINT_GROUP_SPIRALS) {
            spirals = parsed.spirals;
        }
        for (const item of parsed.checkpoints) {
            if (!byCode.has(item.code)) byCode.set(item.code, item);
        }
    }
    const checkpoints = order.flatMap(code => {
        const item = byCode.get(code);
        return item ? [item] : [];
    });
    return groupsUnchecked.length > 0
        ? { checkpoints, spirals, groupsUnchecked }
        : { checkpoints, spirals };
}
