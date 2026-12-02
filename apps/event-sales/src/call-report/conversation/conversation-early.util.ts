import type { TranscriptionPipelineView } from '@lib/call-lib';
import { placementsOf } from './conversation-block.util';
import type { EarlyRecord } from './conversation-record-marker';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Ранние записи разговора и строка главной записи из результата сборки
 * разговора. Чистые функции: без DI, Bitrix и Prisma.
 */

/** Порядковый номер записи в разговоре; нет в местах записей — позиция в списке строк. */
export function orderOf(
    resolution: ConversationResolution,
    transcriptionId: string,
): number {
    const placed = placementsOf(resolution).find(
        record => String(record.transcriptionId) === transcriptionId,
    );
    if (placed !== undefined) return placed.order;

    return (
        resolution.rows.findIndex(row => row.id === transcriptionId) + 1 || 1
    );
}

/** Строка главной (последней) записи разговора; нет — undefined. */
export function mainRowOf(
    resolution: ConversationResolution,
): TranscriptionPipelineView | undefined {
    return resolution.rows.find(row => Number(row.id) === resolution.mainId);
}

/** Номера всех записей разговора по порядку. */
export const idsOf = (resolution: ConversationResolution): number[] =>
    resolution.rows.map(row => Number(row.id));

/** Все записи разговора, кроме главной, по порядку, с номерами. */
export function earlyRecordsOf(
    resolution: ConversationResolution,
): EarlyRecord[] {
    return resolution.rows
        .filter(row => Number(row.id) !== resolution.mainId)
        .map(row => ({ row, order: orderOf(resolution, row.id) }));
}
