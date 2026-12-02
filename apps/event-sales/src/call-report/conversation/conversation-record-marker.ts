import type { Logger } from '@nestjs/common';
import {
    AI_RECORD_SUPERSEDED_STATUS,
    CONVERSATION_RECORD_TYPE,
    pickActiveAnalysis,
    readConversationRecordResult,
    type AiEntityDto,
    type AiService,
    type ConversationRecordResult,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { buildConversationRecordRecord } from './conversation-record-ais.util';

/** Ранняя запись разговора: строка и её порядковый номер в разговоре. */
export interface EarlyRecord {
    row: TranscriptionPipelineView;
    /** Порядковый номер записи в разговоре, с 1. */
    order: number;
}

/** Запись — уже ранняя запись другого действующего разговора. */
export interface ForeignMark {
    transcriptionId: string;
    /** Главная запись того разговора. */
    mainTranscriptionId: number;
}

/** Записи `ais` одной расшифровки. */
const ownRecords = (
    stored: readonly AiEntityDto[],
    transcriptionId: string,
): AiEntityDto[] =>
    stored.filter(
        record => String(record.transcription_id) === transcriptionId,
    );

/** Главная запись по действующей пометке ранней записи; пометки нет — null. */
function activeMainOf(own: readonly AiEntityDto[]): number | null {
    const marker = pickActiveAnalysis(own, CONVERSATION_RECORD_TYPE);
    if (marker === null) return null;

    return (
        readConversationRecordResult(marker.user_result)?.mainTranscriptionId ??
        null
    );
}

/**
 * Пометка ранних записей разговора из нескольких записей: запись `ais` типа
 * CONVERSATION_RECORD_TYPE («разбор этой записи — у главной») и снятие
 * действующего одиночного разбора ранней записи (статус `superseded`, сама
 * запись остаётся). Не `@Injectable`: состояния на звонок нет, хранилище и
 * журнал приходят из сервиса, который его создаёт.
 *
 * Идемпотентна: повторный вызов с тем же составом ничего не дублирует;
 * разговор вырос и главная сменилась — прежняя пометка становится
 * `superseded`, создаётся новая.
 */
export class ConversationRecordMarker {
    constructor(
        private readonly ai: AiService,
        private readonly logger: Logger,
    ) {}

    /** Пометка записи, если она уже ранняя запись разговора (действующая и читаемая), иначе null. */
    async markOf(
        transcriptionId: string,
    ): Promise<ConversationRecordResult | null> {
        const records = await this.ai.findByTranscriptionIds([transcriptionId]);
        const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);

        return marker === null
            ? null
            : readConversationRecordResult(marker.user_result);
    }

    /**
     * Запись сама разбирается как главная (состав изменился): её действующая
     * пометка снимается — статус `superseded`, сама запись остаётся. `records`
     * — записи `ais` этой расшифровки. true — пометка была и снята; сбой
     * записи не бросается (пометка остаётся, ошибка идёт в журнал).
     */
    async release(
        transcriptionId: string,
        records: readonly AiEntityDto[],
    ): Promise<boolean> {
        const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);
        if (marker === null) return false;
        try {
            await this.ai.update(marker.id, {
                status: AI_RECORD_SUPERSEDED_STATUS,
            });
        } catch (error) {
            this.logger.warn(
                `Запись ${transcriptionId}: пометка ранней записи не снята: ${(error as Error).message}`,
            );

            return false;
        }
        this.logger.log(
            `Запись ${transcriptionId}: пометка ранней записи снята — запись разбирается как главная`,
        );

        return true;
    }

    /**
     * Записи `rows`, которые уже ранние записи действующего разговора с
     * главной НЕ из `conversationIds` (то есть не рост этого же разговора, а
     * другой разговор). Такие записи молча не перепомечаются: вызывающий
     * разбирает запись отдельно.
     */
    async foreignMarksOf(
        rows: readonly TranscriptionPipelineView[],
        conversationIds: readonly number[],
    ): Promise<ForeignMark[]> {
        if (rows.length === 0) return [];
        const stored = await this.ai.findByTranscriptionIds(
            rows.map(row => row.id),
        );
        const foreign: ForeignMark[] = [];
        for (const row of rows) {
            const main = activeMainOf(ownRecords(stored, row.id));
            if (main !== null && !conversationIds.includes(main)) {
                foreign.push({
                    transcriptionId: row.id,
                    mainTranscriptionId: main,
                });
            }
        }

        return foreign;
    }

    /**
     * Пометить ранние записи: разбор у `mainTranscriptionId`, в разговоре
     * записи `conversationIds`. Запись, которая уже ранняя запись другого
     * действующего разговора (её главная не из этого состава), не
     * перепомечается — предупреждение в журнал. Сбой на одной записи не мешает
     * остальным; после всех первая ошибка пробрасывается.
     */
    async mark(
        early: readonly EarlyRecord[],
        mainTranscriptionId: number,
        conversationIds: readonly number[],
    ): Promise<void> {
        if (early.length === 0) return;
        const stored = await this.ai.findByTranscriptionIds(
            early.map(item => item.row.id),
        );
        let failure: Error | null = null;
        for (const item of early) {
            try {
                await this.markOne(
                    item,
                    { mainTranscriptionId, conversationIds },
                    ownRecords(stored, item.row.id),
                );
            } catch (error) {
                this.logger.warn(
                    `Запись ${item.row.id} не помечена ранней записью разговора: ${(error as Error).message}`,
                );
                failure ??= error as Error;
            }
        }
        if (failure !== null) throw failure;
    }

    /** Одна запись: пометка (если нужна) и снятие её одиночного разбора. */
    private async markOne(
        item: EarlyRecord,
        target: {
            mainTranscriptionId: number;
            conversationIds: readonly number[];
        },
        own: readonly AiEntityDto[],
    ): Promise<void> {
        const { mainTranscriptionId } = target;
        const marker = pickActiveAnalysis(own, CONVERSATION_RECORD_TYPE);
        const current =
            marker === null
                ? null
                : readConversationRecordResult(marker.user_result);
        if (
            current !== null &&
            current.mainTranscriptionId !== mainTranscriptionId &&
            !target.conversationIds.includes(current.mainTranscriptionId)
        ) {
            this.logger.warn(
                `Запись ${item.row.id} не перепомечена: она уже ранняя запись разговора с главной записью ${current.mainTranscriptionId}, а не ${mainTranscriptionId}`,
            );

            return;
        }
        if (current?.mainTranscriptionId !== mainTranscriptionId) {
            if (marker !== null) {
                await this.ai.update(marker.id, {
                    status: AI_RECORD_SUPERSEDED_STATUS,
                });
            }
            await this.ai.create(
                buildConversationRecordRecord(
                    item.row,
                    mainTranscriptionId,
                    item.order,
                ),
            );
        }
        const analysis = pickActiveAnalysis(own);
        if (analysis !== null) {
            await this.ai.update(analysis.id, {
                status: AI_RECORD_SUPERSEDED_STATUS,
            });
            this.logger.log(
                `Запись ${item.row.id}: одиночный разбор ${analysis.id} снят — запись входит в разговор, разбор у записи ${mainTranscriptionId}`,
            );
        }
    }
}
