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
import {
    consistentSpeakerLabels,
    type PreparedTranscriptRow,
} from './speaker-labels-row.util';

/**
 * Разговор из нескольких записей с подписями говорящих к глубокому разбору.
 * Первичный разбор (склейка, классификация, гейты) собирает разговор по
 * записям без подписей; записи уже подтверждённого разговора здесь
 * перечитываются из базы (сохранённые подписи и свежий updated_at),
 * готовятся по режиму по одной и склеиваются заново. Состав не меняется.
 *
 * Подписи — «всё или ничего» (consistentSpeakerLabels): хоть одна запись с
 * сегментами осталась без подписей — прежний разговор без подписей у всех
 * записей; перечитанная запись стала непригодной — тоже прежний. Ответы
 * модели разметки (и неудачной тоже) добавляются к ответам проверок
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
    const rows = consistentSpeakerLabels(prepared.map(item => item.row));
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

/**
 * Записи разговора для повторного разбора по сохранённому составу (уже
 * проверенные на пригодность): прочие записи — через `prepareRow`, строка
 * вызывающего (`known`) — как есть (её он готовит сам); подписи — «всё или
 * ничего». Без `prepareRow` — записи как в базе.
 */
export async function preparedRecordsOf(
    rows: readonly TranscriptionPipelineView[],
    known: TranscriptionPipelineView,
    prepareRow?: (
        row: TranscriptionPipelineView,
    ) => Promise<TranscriptionPipelineView>,
): Promise<TranscriptionPipelineView[]> {
    if (!prepareRow) return [...rows];

    return consistentSpeakerLabels(
        await Promise.all(
            rows.map(row => (row === known ? row : prepareRow(row))),
        ),
    );
}
