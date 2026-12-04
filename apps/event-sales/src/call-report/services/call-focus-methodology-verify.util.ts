import type { TranscriptSegment } from '@lib/call-lib';
import {
    checkCheckpointQuotes,
    withDisputeReason,
    type CheckpointDisputeReason,
    type MethodologyVerification,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import type { StructuredLlmGateway } from '@lib/llm-gateway';
import { Semaphore } from '@lib/shared/lib/utils/semaphore.util';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    QUOTE_CHECK_SCHEMA_NAME,
    buildQuoteCheckRequests,
    parseQuoteCheck,
    quoteCheckItemsOf,
    quoteCheckRetryOf,
    type QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';
import { METHODOLOGY_GROUP_PARALLEL } from './call-focus-methodology-groups.util';
import { modelCheckpointsOfDto } from './call-focus-methodology.util';
import { settleWaveCall } from './call-focus-retry.util';

/**
 * Проверка вердиктов методики (`verify` конфига, 02.12.2026) перед
 * расчётом пунктов и ограничителей: какие «выполнен» спорные. Сначала код
 * по тем же репликам, что видела модель (цитата не нашлась, слова не той
 * стороны), затем (`verify.quotes`) короткий запрос к модели без
 * расшифровки по пунктам с найденной цитатой: доказывает ли она пункт.
 *
 * Без `verify` ничего не делает: ни расчёта, ни запросов — разбор прежний.
 * Что проверить не удалось, спорным не помечается, а идёт в
 * `quotesUnchecked`: короткая цитата без дословного вхождения, цитата без
 * однозначного места (при проверке моделью), запрос проверки не удался
 * (предупреждение в журнал, разбор не падает) или модель по пункту не
 * ответила и после повтора. Чистая оркестровка: модель зовёт переданная
 * зависимость.
 */

type Completion = VibecodeStructuredCompletionWithUsage;

/** Из чего проверяются вердикты: собранный разбор и реплики, что видела модель. */
export interface MethodologyVerifyInput {
    dto: AgentCallAnalysisDto;
    resolved: ResolvedMethodology | null;
    /** Сырой ответ прохода методики (как его разбирает parseMethodologyPass). */
    passResult: unknown;
    /** Реплики расшифровки, по которым собран текст для модели; нет — null. */
    segments: readonly TranscriptSegment[] | null;
}

export interface MethodologyVerifyOutcome {
    /** Итог проверки; нет — проверка в методике не включена. */
    verification?: MethodologyVerification;
    /** Удавшиеся запросы проверки цитат — в расход разбора. */
    completions: Completion[];
}

export interface QuoteCheckDeps {
    /** Вызов модели на один запрос; ошибку бросает. */
    call(request: QuoteCheckRequest): Promise<Completion>;
    /** Запрос не удался: журнал и (если отложена) тревога. */
    settleFailure(request: QuoteCheckRequest, error: unknown): Promise<void>;
    warn(message: string): void;
}

/** Итог проверки цитат моделью. */
interface QuoteCheckOutcome {
    /** Пункты, чью цитату модель сочла недоказывающей. */
    notProving: string[];
    /** Пункты, чей запрос не удался или по которым модель не ответила. */
    unchecked: string[];
    completions: Completion[];
}

/** Запросов на один набор пунктов: первый и один повтор по пропущенным. */
const QUOTE_CHECK_ATTEMPTS = 2;

/** Вызов модели на один запрос — в общих слотах проверки. */
type QuoteCheckCall = (request: QuoteCheckRequest) => Promise<Completion>;

/**
 * Предупреждение о пунктах без ответа: сколько из скольких, был ли ответ
 * разобран и чем кончился повтор (не ответила и там или сам не удался).
 */
function unansweredWarning(
    unchecked: readonly string[],
    total: number,
    unparsed: boolean,
    retryFailed: boolean,
): string {
    const unparsedNote = unparsed ? ' (ответ модели не разобран)' : '';
    const retryNote = retryFailed
        ? `${unparsedNote}, повторный запрос не удался`
        : ` и после повтора${unparsedNote}`;
    return (
        `Проверка цитат методики: модель не ответила по ${unchecked.length} из ${total} пунктов${retryNote}` +
        ` — пункты ${unchecked.join(', ')} не спорные и не проверены`
    );
}

/**
 * Один набор пунктов: запрос и, если остались пункты без ответа (или ответ
 * не разобран), один повтор только по ним — модель чаще всего отвечала
 * пустым списком (03.12.2026). Сбой запроса — журнал и тревога
 * (settleFailure), без повтора; тревога одна на набор: первый запрос не
 * удался — повтора нет. Что осталось без ответа, не спорное, но и не
 * проверено — в quotesUnchecked (правка ревью 02.12.2026).
 */
async function checkQuoteBatch(
    request: QuoteCheckRequest,
    call: QuoteCheckCall,
    deps: QuoteCheckDeps,
): Promise<QuoteCheckOutcome> {
    const answers = new Map<string, boolean>();
    const completions: Completion[] = [];
    let pending: QuoteCheckRequest | null = request;
    let attempts = 0;
    let failed = false;
    let unparsed = false;
    while (pending !== null && attempts < QUOTE_CHECK_ATTEMPTS) {
        attempts += 1;
        let completion: Completion;
        try {
            completion = await call(pending);
        } catch (error: unknown) {
            await deps.settleFailure(pending, error);
            failed = true;
            break;
        }
        completions.push(completion);
        const parsed = parseQuoteCheck(completion.result, pending.codes);
        unparsed = parsed === null;
        for (const [code, proves] of parsed ?? []) answers.set(code, proves);
        pending = quoteCheckRetryOf(request, answers);
    }
    const unchecked = request.codes.filter(code => !answers.has(code));
    // Не удался первый запрос — ответа не было, сбой уже в журнале. Не
    // удался повтор — первый ответ был пустым, частичным или не разобран:
    // это предупреждение не теряется.
    if (unchecked.length > 0 && completions.length > 0) {
        deps.warn(
            unansweredWarning(
                unchecked,
                request.codes.length,
                unparsed,
                failed,
            ),
        );
    }
    return {
        notProving: request.codes.filter(code => answers.get(code) === false),
        unchecked,
        completions,
    };
}

/** Запросы проверки цитат: не больше METHODOLOGY_GROUP_PARALLEL одновременно. */
async function runQuoteChecks(
    requests: readonly QuoteCheckRequest[],
    deps: QuoteCheckDeps,
): Promise<QuoteCheckOutcome> {
    const slots = new Semaphore(METHODOLOGY_GROUP_PARALLEL);
    const call: QuoteCheckCall = request => slots.run(() => deps.call(request));
    const batches = await Promise.all(
        requests.map(request => checkQuoteBatch(request, call, deps)),
    );
    return {
        notProving: batches.flatMap(batch => batch.notProving),
        unchecked: batches.flatMap(batch => batch.unchecked),
        completions: batches.flatMap(batch => batch.completions),
    };
}

/** Итог проверки: спорные и (если есть) непроверенные пункты. */
const verificationOf = (
    disputes: Record<string, CheckpointDisputeReason[]>,
    unchecked: readonly string[],
): MethodologyVerification => ({
    disputes,
    ...(unchecked.length > 0 ? { quotesUnchecked: [...unchecked] } : {}),
});

/** Спорные пункты разбора: проверки кодом и (verify.quotes) моделью. */
export async function verifyMethodologyOfDto(
    input: MethodologyVerifyInput,
    deps: QuoteCheckDeps,
): Promise<MethodologyVerifyOutcome> {
    const methodology = input.resolved?.methodology;
    if (methodology?.verify === undefined) return { completions: [] };
    // Пункты по ответу модели до взаимоисключения и применимости: проверка
    // цитат идёт раньше них (methodology-model-results).
    const checkpoints = modelCheckpointsOfDto(
        input.dto,
        input.resolved,
        input.passResult,
    );
    const code = checkCheckpointQuotes(
        methodology,
        checkpoints,
        input.segments,
    );
    // Не проверено: короткая цитата без дословного вхождения; при проверке
    // моделью — ещё цитаты без однозначного места (их не с чем показать).
    const withQuotes = methodology.verify.quotes === true;
    const codeUnchecked = [
        ...code.unchecked,
        ...(withQuotes ? code.unplaced : []),
    ];
    if (!withQuotes || code.located.length === 0) {
        return {
            verification: verificationOf(code.disputes, codeUnchecked),
            completions: [],
        };
    }
    const quotes = await runQuoteChecks(
        buildQuoteCheckRequests(
            quoteCheckItemsOf(methodology, code.located, input.segments ?? []),
        ),
        deps,
    );
    let disputes: Record<string, CheckpointDisputeReason[]> = code.disputes;
    for (const notProving of quotes.notProving) {
        disputes = withDisputeReason(disputes, notProving, 'quote_not_proving');
    }
    return {
        verification: verificationOf(disputes, [
            ...codeUnchecked,
            ...quotes.unchecked,
        ]),
        completions: quotes.completions,
    };
}

/**
 * Зависимости проверки цитат у сервиса разбора: тот же шлюз, домен и
 * модель, что у прохода методики; тревога «не ответил никто» отложена и
 * уходит при сбое (повтора при сбое у проверки нет) — одна на запрос, а
 * значит и на набор пунктов: повтор по пропущенным идёт, только если
 * первый запрос удался. Сбой повтора подписан как повторный запрос.
 */
export function quoteCheckDepsOf(
    llm: Pick<
        StructuredLlmGateway,
        'structuredCompletionWithUsage' | 'reportExhausted'
    >,
    domain: string,
    model: string | undefined,
    warn: (message: string) => void,
): QuoteCheckDeps {
    return {
        call: request =>
            llm.structuredCompletionWithUsage(
                request.prompt,
                request.userContent,
                QUOTE_CHECK_SCHEMA_NAME,
                request.schema,
                domain,
                { model, deferExhaustedAlert: true },
            ),
        settleFailure: async (request, error) => {
            await settleWaveCall(
                { ok: false, error, attempts: 1 },
                {
                    title: `${request.retry ? 'Повторный запрос' : 'Запрос'} проверки цитат методики (пунктов ${request.codes.length}, спорными не помечены)`,
                    schemaName: QUOTE_CHECK_SCHEMA_NAME,
                    domain,
                },
                {
                    warn,
                    reportExhausted: (exhausted, info) =>
                        llm.reportExhausted(exhausted, info),
                },
            );
        },
        warn: message => warn(`${message} (${domain})`),
    };
}
