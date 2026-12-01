import {
    readConversationBlock,
    type ConversationBlock,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { AnalysisEvidenceSource } from '../../agent-gate/services/agent-analysis-intake.types';
import { durationSecOf } from '../../agent-gate/services/agent-analysis-prepare.util';
import type {
    AgentAnalysisRewriteOutcome,
    AgentAnalysisRewriteSource,
    AgentAnalysisSmartRewriteService,
} from '../../agent-gate/services/agent-analysis-smart-rewrite.service';
import type { ConversationSourceService } from './conversation-source.service';
import type {
    AnalysisSource,
    ConversationRestoreOptions,
} from './conversation-source.types';

/**
 * Повторные разборы (догон, переразбор, перепроверка, предпросмотр, догон
 * признаков, дописывание карточек) работают по составу разговора, который
 * сохранён в разборе главной записи (`user_result.conversation`): модель не
 * нужна, источник собирается из записей состава. Одиночная запись (блока
 * нет) идёт прежним путём — здесь для неё всегда `null`.
 */

/** Разговор из нескольких записей, восстановленный по сохранённому составу. */
export interface RestoredConversation {
    /** Состав разговора из действующего разбора главной записи. */
    block: ConversationBlock;
    /** Источник: склеенный текст, сегменты и длительность всего разговора на общей оси. */
    source: AnalysisSource;
}

/**
 * Разговор по составу из `user_result` разбора записи `row`. Блока нет,
 * источника восстановления нет либо запись состава не нашлась или пуста
 * (источник откатился к одиночной записи) — `null`: разбор идёт по одной
 * записи, как раньше. Сбой хранилища пробрасывается. `options` — только у
 * путей, которые по источнику разбирают звонок заново (разметка говорящих
 * у записей разговора); без них вызов восстановления прежний.
 */
export async function restoreConversation(
    restorer: Pick<ConversationSourceService, 'restore'> | undefined,
    row: TranscriptionPipelineView,
    userResult: unknown,
    options?: ConversationRestoreOptions,
): Promise<RestoredConversation | null> {
    const block = readConversationBlock(userResult);
    if (block === null || restorer === undefined) return null;
    const source = options
        ? await restorer.restore(row, block, options)
        : await restorer.restore(row, block);

    return source.conversation === null ? null : { block, source };
}

/**
 * Сегменты и длительность для сверки цитат разбора: всего разговора, если
 * разбор шёл по разговору, иначе одной записи — ровно как раньше.
 */
export function evidenceOf(
    row: Pick<TranscriptionPipelineView, 'durationSec' | 'segments'>,
    conversation: RestoredConversation | null | undefined,
): AnalysisEvidenceSource {
    return conversation
        ? {
              durationSec: conversation.source.durationSec,
              segments: conversation.source.segments,
          }
        : { durationSec: durationSecOf(row), segments: row.segments };
}

/**
 * Карточка переписывается по записи разбора: у разговора — с источником
 * разговора (вторым аргументом), у одиночной записи вызов прежний.
 */
export function rewriteCardOf(
    rewrite: Pick<AgentAnalysisSmartRewriteService, 'rewrite'>,
    record: AgentAnalysisRewriteSource,
    conversation: RestoredConversation | null | undefined,
): Promise<AgentAnalysisRewriteOutcome> {
    return conversation
        ? rewrite.rewrite(record, conversation.source)
        : rewrite.rewrite(record);
}
