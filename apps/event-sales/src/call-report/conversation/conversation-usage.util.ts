import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { AgentAnalysisUsageDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { sumCompletionUsage } from '../services/call-analysis-usage.util';

/**
 * Расход проверок «это продолжение?» в расходе разбора главной записи — так
 * же, как расход подготовки длинного разговора входит в сумму фокус-разбора.
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Сумма двух значений; нет сведений ни в одном — null. */
function sumNullable(left: number | null, right: number | null): number | null {
    if (left === null) return right;
    if (right === null) return left;

    return left + right;
}

/** Расход по поставщикам: записи одного поставщика складываются, порядок — первого появления. */
function mergeByProvider(
    base: AgentAnalysisUsageDto['byProvider'],
    extra: AgentAnalysisUsageDto['byProvider'],
): AgentAnalysisUsageDto['byProvider'] {
    const merged = new Map<string, { tokens: number; calls: number }>();
    for (const entry of [...(base ?? []), ...(extra ?? [])]) {
        const current = merged.get(entry.provider) ?? { tokens: 0, calls: 0 };
        merged.set(entry.provider, {
            tokens: current.tokens + entry.tokens,
            calls: current.calls + entry.calls,
        });
    }
    if (merged.size === 0) return undefined;

    return [...merged].map(([provider, entry]) => ({ provider, ...entry }));
}

/** Сумма двух расходов разбора: токены, вызовы, поставщики. */
export function mergeAnalysisUsage(
    base: AgentAnalysisUsageDto,
    extra: AgentAnalysisUsageDto,
): AgentAnalysisUsageDto {
    const byProvider = mergeByProvider(base.byProvider, extra.byProvider);
    const provider = base.provider ?? extra.provider;

    return {
        tokens: base.tokens + extra.tokens,
        promptTokens: sumNullable(base.promptTokens, extra.promptTokens),
        completionTokens: sumNullable(
            base.completionTokens,
            extra.completionTokens,
        ),
        calls: base.calls + extra.calls,
        callsWithUsage: base.callsWithUsage + extra.callsWithUsage,
        model: base.model ?? extra.model,
        ...(provider ? { provider } : {}),
        ...(byProvider ? { byProvider } : {}),
    };
}

/**
 * Расход разбора с проверками «это продолжение?». Ответов модели не было
 * (всё из кэша) — расход прежний, без изменений; расхода разбора не было —
 * расход одних проверок.
 */
export function addCompletionsUsage(
    usage: AgentAnalysisUsageDto | undefined,
    completions: readonly StructuredLlmResponse[],
): AgentAnalysisUsageDto | undefined {
    if (completions.length === 0) return usage;
    const extra = sumCompletionUsage(completions);

    return usage === undefined ? extra : mergeAnalysisUsage(usage, extra);
}
