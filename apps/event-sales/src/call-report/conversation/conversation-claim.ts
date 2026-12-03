import type { Logger } from '@nestjs/common';
import {
    CONVERSATION_RECORD_TYPE,
    pickActiveAnalysis,
    readConversationBlock,
    readConversationRecordResult,
    type AiEntityDto,
    type AiService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { idsOf } from './conversation-early.util';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Можно ли взять найденный состав разговора, ничего не сломав в уже
 * записанных разговорах. Нельзя, если какая-то запись нового состава
 * (ранняя или главная):
 *  - уже ранняя в другом действующем разговоре, чья главная не из нового
 *    состава (это не рост того же разговора, а чужой разговор);
 *  - сама главная действующего разговора, из которого выпала бы запись: та
 *    помечена ранней этого разговора, отдельного разбора у неё нет, и после
 *    замены разбор её не содержал бы нигде (запись, пришедшая с опозданием,
 *    перестроила цепочку).
 * Тогда вызывающий разбирает якорь отдельно, а записанные разговоры остаются
 * как есть; в журнал — предупреждение. Это безопаснее, чем возвращать
 * выпавшей записи отдельный разбор: у ранней записи его может не быть вовсе.
 *
 * Не `@Injectable`: записи `ais` читает вызывающий сервис одним запросом.
 */

/** Почему запись нового состава нельзя молча взять в разговор. */
export interface ConversationClaim {
    transcriptionId: string;
    /** Запись — ранняя в действующем разговоре с этой главной (не из нового состава); нет — null. */
    earlyOf: number | null;
    /** Записи её действующего разговора, которые выпали бы из нового состава. */
    dropped: number[];
}

/** Главная по действующей пометке ранней записи; пометки нет — null. */
function activeMainOf(own: readonly AiEntityDto[]): number | null {
    const marker = pickActiveAnalysis(own, CONVERSATION_RECORD_TYPE);
    if (marker === null) return null;

    return (
        readConversationRecordResult(marker.user_result)?.mainTranscriptionId ??
        null
    );
}

/** Записи действующего разговора, где запись — главная; разговора нет — пусто. */
function activeConversationOf(own: readonly AiEntityDto[]): number[] {
    const block = readConversationBlock(pickActiveAnalysis(own)?.user_result);

    return (block?.records ?? []).map(record => record.transcriptionId);
}

/** Препятствия по каждой записи нового состава (только те, где они есть). */
export function claimsOf(
    stored: readonly AiEntityDto[],
    rows: readonly TranscriptionPipelineView[],
    conversationIds: readonly number[],
): ConversationClaim[] {
    const claims: ConversationClaim[] = [];
    for (const row of rows) {
        const own = stored.filter(
            record => String(record.transcription_id) === row.id,
        );
        const main = activeMainOf(own);
        const earlyOf =
            main !== null && !conversationIds.includes(main) ? main : null;
        const dropped = activeConversationOf(own).filter(
            id => !conversationIds.includes(id),
        );
        if (earlyOf !== null || dropped.length > 0) {
            claims.push({ transcriptionId: row.id, earlyOf, dropped });
        }
    }

    return claims;
}

/** Препятствие словами для журнала. */
const claimText = (claim: ConversationClaim): string =>
    [
        claim.earlyOf === null
            ? null
            : `запись ${claim.transcriptionId} уже ранняя в разговоре с главной записью ${claim.earlyOf}`,
        claim.dropped.length === 0
            ? null
            : `из разговора записи ${claim.transcriptionId} выпали бы записи ${claim.dropped.join(', ')}`,
    ]
        .filter((part): part is string => part !== null)
        .join(', ');

/**
 * Найденный состав нельзя взять (см. описание файла) — предупреждение в
 * журнал и true; можно — false.
 */
export async function isClaimedElsewhere(
    ai: Pick<AiService, 'findByTranscriptionIds'>,
    logger: Pick<Logger, 'warn'>,
    domain: string,
    resolution: ConversationResolution,
): Promise<boolean> {
    const ids = idsOf(resolution);
    const stored = await ai.findByTranscriptionIds(
        resolution.rows.map(row => row.id),
    );
    const claims = claimsOf(stored, resolution.rows, ids);
    if (claims.length === 0) return false;
    logger.warn(
        `Разговор из нескольких записей (${domain}): состав ${ids.join(', ')} не склеивается — ${claims.map(claimText).join('; ')} — запись разбирается отдельно`,
    );

    return true;
}
