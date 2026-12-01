import { Semaphore } from '@lib/shared/lib/utils/semaphore.util';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import {
    mergeMethodologyGroupAnswers,
    type MethodologyGroupAnswer,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import { sumNullable } from './call-analysis-usage.util';
import type { MethodologyGroupsPassSpec } from './call-focus-methodology.util';

/**
 * Прогон прохода «методика» в режиме групп (01.12.2026): запросы групп и
 * спиралей идут к модели не больше трёх одновременно на звонок (общие
 * пределы поставщика держит шлюз — второго общего ограничителя нет),
 * ответы склеиваются в один ответ прохода той же формы, что у одного
 * запроса, расход токенов суммируется.
 *
 * Устойчивость: сорвался или вернул мусор один запрос — проход не падает,
 * пункты группы получают «не применимо», код группы — в `groupsUnchecked`
 * ответа, в журнале предупреждение. Сорвались ВСЕ запросы — ошибка первого
 * бросается: для волны разбора это сбой прохода, как у одного запроса
 * (повтор, неполный разбор, догон). Чистая оркестровка без DI.
 */

/** Сколько запросов групп одного звонка идут к модели одновременно. */
export const METHODOLOGY_GROUP_PARALLEL = 3;

type Completion = VibecodeStructuredCompletionWithUsage;

/** Ответ прохода в режиме групп: склейка плюс ответы запросов для учёта расхода. */
export type MethodologyGroupsCompletion = Completion & {
    /** Удавшиеся вызовы групп — по ним расход по поставщикам. */
    parts: Completion[];
};

export interface MethodologyGroupsDeps {
    /** Вызов модели на один запрос; ошибку бросает. */
    call(request: MethodologyPassRequest): Promise<Completion>;
    /** Сбой запроса группы при удавшемся проходе: журнал и отложенная тревога. */
    settleFailure(
        request: MethodologyPassRequest,
        error: unknown,
    ): Promise<void>;
    warn(message: string): void;
}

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

/** Проход режима групп: запросы с пределом одновременности и склейка ответов. */
export async function runMethodologyGroups(
    pass: Pick<MethodologyGroupsPassSpec, 'label' | 'requests' | 'order'>,
    deps: MethodologyGroupsDeps,
): Promise<MethodologyGroupsCompletion> {
    const slots = new Semaphore(METHODOLOGY_GROUP_PARALLEL);
    const settled = await Promise.allSettled(
        pass.requests.map(request => slots.run(() => deps.call(request))),
    );
    const failed = settled.flatMap((outcome, index) =>
        outcome.status === 'rejected'
            ? [
                  {
                      request: pass.requests[index],
                      error: outcome.reason as unknown,
                  },
              ]
            : [],
    );
    if (failed.length === pass.requests.length && failed.length > 0) {
        throw failed[0].error;
    }
    for (const failure of failed) {
        await deps.settleFailure(failure.request, failure.error);
    }
    const parts: Completion[] = [];
    const answers: MethodologyGroupAnswer[] = settled.map((outcome, index) => {
        if (outcome.status === 'rejected') {
            return { request: pass.requests[index], result: null };
        }
        parts.push(outcome.value);
        return { request: pass.requests[index], result: outcome.value.result };
    });
    const result = mergeMethodologyGroupAnswers(pass.order, answers);
    if (result.groupsUnchecked !== undefined) {
        deps.warn(
            `Проход «${pass.label}»: не проверены группы ${result.groupsUnchecked.join(', ')} ` +
                `из ${pass.requests.length} — их пункты «не применимо»`,
        );
    }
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
