import {
    hasSpeakerLabels,
    stitchConversation,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { isUsableRow } from '../conversation/conversation-rows.util';
import {
    conversationSourceOf,
    recordSourceOf,
} from '../conversation/conversation-source.util';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import type { PreparedTranscriptRow } from './speaker-labels-row.util';

/**
 * Разговор из нескольких записей с подписями говорящих к глубокому разбору.
 * Первичный разбор (склейка, классификация, гейты) собирает разговор по
 * записям без подписей; записи уже подтверждённого разговора здесь
 * перечитываются из базы (сохранённые подписи и свежий updated_at),
 * готовятся по режиму по одной и склеиваются заново. Состав не меняется.
 *
 * Подписей не оказалось ни у одной записи или перечитанная запись стала
 * непригодной — прежний разговор (с выключенной разметкой ничего не
 * меняется). Ответы модели разметки добавляются к ответам проверок
 * разговора — их расход входит в расход разбора главной записи. Сбой
 * чтения пробрасывается: решает вызывающий.
 */
export async function preparedConversationOf(
    resolution: ConversationResolution,
    reread: (id: string) => Promise<TranscriptionPipelineView>,
    prepare: (row: TranscriptionPipelineView) => Promise<PreparedTranscriptRow>,
): Promise<ConversationResolution> {
    const prepared: PreparedTranscriptRow[] = [];
    for (const row of resolution.rows) {
        prepared.push(await prepare(await reread(row.id)));
    }
    const extra = prepared.flatMap(item => item.completions);
    const completions = [...resolution.completions, ...extra];
    const rows = prepared.map(item => item.row);
    if (
        !rows.some(row => hasSpeakerLabels(row.segments)) ||
        !rows.every(isUsableRow)
    ) {
        return extra.length === 0 ? resolution : { ...resolution, completions };
    }

    return {
        ...resolution,
        rows,
        source: conversationSourceOf(
            stitchConversation(rows.map(recordSourceOf)),
        ),
        completions,
    };
}
