import {
    CORE_CAPS,
    evaluateMethodology,
    methodologyAppliesTo,
    methodologyDisplayTitle,
    methodologyPassModeOf,
    modelCheckpointResults,
    type CheckpointResult,
    type Methodology,
    type MethodologyAnalysisView,
    type MethodologyCap,
    type MethodologyEvaluation,
    type MethodologyOutcome,
    type MethodologyVerification,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import { isConnectionLostReported } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
import { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
    modelCheckpointsFor,
    parseMethodologyPass,
} from '../contracts/methodology-pass.contract';
import {
    buildMethodologyGroupRequests,
    type MethodologyPassRequest,
} from '../contracts/methodology-pass-groups.contract';
import {
    withPassVotes,
    type MethodologyPassVoting,
} from './call-focus-methodology-votes.util';

/**
 * Шаг «методика» фокус-разбора (этап 1 плана методики Полянского), вынесен
 * из CallFocusAnalysisService по лимиту файла: сборка четвёртого прохода по
 * конфигу методики портала и применение ограничителей ядра и методики к
 * собранному разбору. Чистые функции над dto.
 */

/** Проход «методика» одним запросом (режим single, как было). */
export interface MethodologySinglePassSpec extends MethodologyPassVoting {
    key: 'methodology';
    label: string;
    mode: 'single';
    prompt: string;
    schema: Record<string, unknown>;
    /** Коды модельных пунктов запроса — только при голосовании. */
    order?: string[];
}

/**
 * Проход «методика» в режиме групп: запрос на каждую группу пунктов и
 * запрос спиралей; ответы склеиваются в один ответ прохода
 * (call-focus-methodology-groups.util).
 */
export interface MethodologyGroupsPassSpec extends MethodologyPassVoting {
    key: 'methodology';
    label: string;
    mode: 'groups';
    requests: MethodologyPassRequest[];
    /** Коды модельных пунктов типа в порядке конфига — порядок склейки. */
    order: string[];
}

/** Проход «методика» в терминах фокус-проходов сервиса. */
export type MethodologyPassSpec =
    | MethodologySinglePassSpec
    | MethodologyGroupsPassSpec;

/**
 * Подпись прохода в журнале — со строчной, как у остальных проходов:
 * «методика Полянского», «методика «Своя»». В промпт не уходит.
 */
function passLabelOf(methodology: Methodology): string {
    const name = methodologyDisplayTitle(methodology);
    return `${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

/**
 * Проход по пунктам типа звонка; методики нет или спрашивать нечего — null.
 * Режим прохода — из конфига методики (passMode, по умолчанию single),
 * голосование — passVotes (call-focus-methodology-votes.util).
 */
export function buildMethodologyPass(
    resolved: ResolvedMethodology | null,
    callType: string | null,
): MethodologyPassSpec | null {
    if (resolved === null) return null;
    const { methodology } = resolved;
    const label = passLabelOf(methodology);
    const order = modelCheckpointsFor(methodology, callType).map(
        checkpoint => checkpoint.code,
    );
    if (methodologyPassModeOf(methodology) === 'groups') {
        const requests = buildMethodologyGroupRequests(methodology, callType);
        if (requests.length === 0) return null;
        return withPassVotes(methodology, order, {
            key: 'methodology',
            label,
            mode: 'groups',
            requests,
            order,
        });
    }
    const schema = buildMethodologyPassSchema(methodology, callType);
    if (schema === null) return null;
    return withPassVotes(methodology, order, {
        key: 'methodology',
        label,
        mode: 'single',
        prompt: buildMethodologyPassPrompt(methodology, callType),
        schema,
    });
}

/**
 * Поправки фактов методики: `needsNotAssessed` — потребности в звонке не
 * оценивались (блок правила холодного звонка был в задании), факты
 * «выявлены ли» и «сколько» неизвестны — ограничители и пункты по ним не
 * срабатывают; молчат и ограничители ядра о связи показа с потребностями
 * (NEEDS_LINK_CORE_CAPS).
 */
export interface MethodologyFactsOptions {
    needsNotAssessed?: boolean;
}

/**
 * Ограничители ядра, которые судят показ по связи с потребностями клиента:
 * при «потребности не оценивались» им не на что опереться — снимаются.
 * Пункты методики и сигналы по спиралям не трогаются.
 */
export const NEEDS_LINK_CORE_CAPS: readonly string[] = [
    'core.presentation_without_need_link',
];

/** Ограничители ядра с поправкой на «потребности не оценивались». */
export const coreCapsFor = (
    facts: MethodologyFactsOptions,
): readonly MethodologyCap[] =>
    facts.needsNotAssessed
        ? CORE_CAPS.filter(cap => !NEEDS_LINK_CORE_CAPS.includes(cap.code))
        : CORE_CAPS;

/** Срез разбора для фактов методики — только нужные поля. */
export function toMethodologyView(
    dto: AgentCallAnalysisDto,
    options: MethodologyFactsOptions = {},
): MethodologyAnalysisView {
    const step = dto.nextStep;
    return {
        callType: dto.callType ?? null,
        sections: (dto.sections ?? []).map(section => ({
            section: section.section,
            relevance: section.relevance,
            score: section.score,
        })),
        score: dto.score,
        needsFound: options.needsNotAssessed ? undefined : dto.needsFound,
        needs: options.needsNotAssessed ? undefined : dto.needs,
        presentationDone: dto.presentationDone,
        priceDiscussed: dto.priceDiscussed,
        productive: dto.productive,
        nextStep: step
            ? {
                  set: step.set,
                  date: step.date ?? null,
                  time: step.time ?? null,
                  goal: step.goal ?? null,
                  clientAction: step.clientAction ?? null,
                  managerAction: step.managerAction ?? null,
              }
            : step,
        talkRatioPct: dto.talkRatioPct,
        questionsCount: dto.questionsCount,
        interlocutorRole: dto.interlocutorRole,
        specialist: dto.specialist,
        hvostSteps: dto.hvostSteps,
        dealProgress: dto.dealProgress,
        // Обрыв связи — не вина менеджера: ограничители и пункты о конце
        // разговора при нём не срабатывают (methodology-connection-lost).
        connectionLost: isConnectionLostReported(dto),
    };
}

export interface MethodologyApplySummary {
    capsTriggered: number;
    capsApplied: number;
    methodology: MethodologyOutcome | null;
}

/**
 * Расчёт методики по dto без записи в него: пункты, ограничители, итог.
 * `verification` — итог проверки вердиктов (спорные пункты — «не знаем»);
 * нет — расчёт прежний. `facts` — поправки фактов (MethodologyFactsOptions).
 */
export function evaluateMethodologyOfDto(
    dto: AgentCallAnalysisDto,
    resolved: ResolvedMethodology | null,
    passResult: unknown,
    talkRatioMax: number | null,
    verification?: MethodologyVerification,
    facts: MethodologyFactsOptions = {},
): MethodologyEvaluation {
    const methodology = resolved?.methodology ?? null;
    const pass =
        methodology === null
            ? null
            : parseMethodologyPass(
                  passResult,
                  modelCheckpointsFor(methodology, dto.callType ?? null).map(
                      checkpoint => checkpoint.code,
                  ),
              );
    return evaluateMethodology({
        view: toMethodologyView(dto, facts),
        methodology,
        pass,
        coreCaps: coreCapsFor(facts),
        norms: { talkRatioPct: talkRatioMax },
        ...(verification ? { verification } : {}),
    });
}

/**
 * Пункты по ответу модели — до взаимоисключения, применимости и правил
 * кода: их проверяет проверка вердиктов (порядок расчёта: ответы модели →
 * проверка цитат → взаимоисключение → применимость). Иначе пункт, который
 * исключила ещё не оспоренная ошибка, ушёл бы из проверки, а после спора
 * ошибки остался бы «выполнен» непроверенным. Методика не для этого типа
 * звонка — пусто.
 */
export function modelCheckpointsOfDto(
    dto: AgentCallAnalysisDto,
    resolved: ResolvedMethodology | null,
    passResult: unknown,
): CheckpointResult[] {
    const methodology = resolved?.methodology ?? null;
    const callType = dto.callType ?? null;
    if (methodology === null || !methodologyAppliesTo(methodology, callType)) {
        return [];
    }
    return modelCheckpointResults(
        methodology,
        callType,
        parseMethodologyPass(
            passResult,
            modelCheckpointsFor(methodology, callType).map(
                checkpoint => checkpoint.code,
            ),
        ),
        isConnectionLostReported(dto),
    );
}

/**
 * Ограничители ядра (всегда) и методика портала поверх собранного dto:
 * оценки разделов и итог срезаются до потолков, список сработавших
 * ограничителей и итог методики пишутся в dto. Исходные (несрезанные)
 * оценки остаются в `capsTriggered[].before`. `verification` — итог
 * проверки вердиктов (verify методики); `facts` — поправки фактов
 * (потребности не оценивались — ограничители по ним молчат).
 */
export function applyMethodologyToDto(
    dto: AgentCallAnalysisDto,
    resolved: ResolvedMethodology | null,
    passResult: unknown,
    talkRatioMax: number | null,
    verification?: MethodologyVerification,
    facts: MethodologyFactsOptions = {},
): MethodologyApplySummary {
    const evaluation = evaluateMethodologyOfDto(
        dto,
        resolved,
        passResult,
        talkRatioMax,
        verification,
        facts,
    );
    for (const section of dto.sections ?? []) {
        const capped = evaluation.sections.find(
            item => item.section === section.section,
        );
        if (capped !== undefined && capped.score !== section.score) {
            section.score = capped.score;
        }
    }
    if (evaluation.score !== undefined) dto.score = evaluation.score;
    dto.capsTriggered = evaluation.capsTriggered;
    dto.methodology = evaluation.methodology;
    return {
        capsTriggered: evaluation.capsTriggered.length,
        capsApplied: evaluation.capsTriggered.filter(cap => cap.applied).length,
        methodology: evaluation.methodology,
    };
}
