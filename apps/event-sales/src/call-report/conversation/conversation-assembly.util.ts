import type {
    TranscriptionConversationCandidate,
    TranscriptionPipelineView,
    TranscriptionStoreService,
} from '@lib/call-lib';
import {
    planConversationChain,
    type ConversationChain,
} from './conversation-chain.util';
import type { ConversationCheckCache } from './conversation-check.cache';
import {
    ConversationCheckRun,
    type ConversationGateway,
    type ConversationLogger,
} from './conversation-check-run';
import { entityNamesOf } from './conversation-entity.util';
import {
    formatConversationSpendLog,
    formatOverlongJoinedLog,
    formatOverlongLog,
    type ConversationSpendKind,
} from './conversation-log.util';
import type { ConversationRowReader } from './conversation-row-reader';
import {
    conversationChainOptionsOf,
    conversationQueryOf,
    toChainCandidates,
    type ConversationSearchScope,
} from './conversation-rows.util';
import type { ConversationSettings } from './conversation-settings.util';

/**
 * Общее у сборки разговора и теневой проверки: поиск соседей якоря и его
 * цепочки, проверка пар на один вызов и строки журнала о расходе и пределе.
 * Без DI и состояния: всё приходит аргументами.
 */

/** Что нужно сборке разговора: хранилище, чтение строк, модель, кэш, журнал. */
export interface ConversationAssemblyDeps {
    transcriptions: Pick<
        TranscriptionStoreService,
        'findConversationCandidates'
    >;
    reader: ConversationRowReader;
    gateway: ConversationGateway;
    cache: ConversationCheckCache;
    logger: ConversationLogger;
}

/** Соседи якоря из хранилища и цепочка, в которой лежит якорь. */
export interface FoundChain {
    stored: TranscriptionConversationCandidate[];
    chain: ConversationChain;
}

/** Соседи якоря из хранилища и его цепочка; у якоря нет ключа поиска — null. */
export async function findConversationChain(
    deps: Pick<ConversationAssemblyDeps, 'transcriptions'>,
    domain: string,
    anchor: TranscriptionPipelineView,
    settings: ConversationSettings,
    scope: ConversationSearchScope,
): Promise<FoundChain | null> {
    const query = conversationQueryOf(anchor, scope);
    if (query === null) return null;
    const stored = await deps.transcriptions.findConversationCandidates(
        domain,
        query,
    );

    return {
        stored,
        chain: planConversationChain(
            Number(anchor.id),
            toChainCandidates(stored),
            conversationChainOptionsOf(settings, scope),
        ),
    };
}

/** Проверка пар на один вызов: названия карточек — из найденных соседей. */
export const newCheckRun = (
    deps: ConversationAssemblyDeps,
    domain: string,
    stored: readonly TranscriptionConversationCandidate[],
): ConversationCheckRun =>
    new ConversationCheckRun(
        deps.gateway,
        deps.cache,
        deps.logger,
        domain,
        entityNamesOf(stored),
    );

/**
 * Расход проверок, который не попадёт в разбор, — строкой в журнал:
 * `miss` — склейки нет, `shadow` — теневые проверки. Проверок не было —
 * строки нет.
 */
export function noteSpend(
    logger: ConversationLogger,
    domain: string,
    anchorId: number,
    run: ConversationCheckRun,
    kind: ConversationSpendKind,
): void {
    if (run.requestsSent + run.cacheHits === 0) return;
    logger.log(
        formatConversationSpendLog({
            domain,
            transcriptionId: anchorId,
            kind,
            requests: run.requestsSent,
            cacheHits: run.cacheHits,
            tokens: run.tokensSpent,
        }),
    );
}

/**
 * Цепочка длиннее предела — строка в журнал: своя цепочка (только в
 * применяемой сборке — это не разговор) или сцепка с другими карточками
 * (взята своя цепочка; в тени — так было бы).
 */
export function noteOverlong(
    logger: ConversationLogger,
    domain: string,
    transcriptionId: number,
    chain: ConversationChain,
    shadow: boolean,
): void {
    if (chain.overlongLength !== null && !shadow) {
        logger.log(
            formatOverlongLog({
                domain,
                transcriptionId,
                length: chain.overlongLength,
            }),
        );
    }
    if (chain.overlongJoinedLength !== null) {
        logger.log(
            formatOverlongJoinedLog({
                domain,
                transcriptionId,
                length: chain.overlongJoinedLength,
                shadow,
            }),
        );
    }
}
