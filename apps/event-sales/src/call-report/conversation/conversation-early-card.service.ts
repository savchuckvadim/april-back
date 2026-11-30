import { Injectable, Logger } from '@nestjs/common';
import {
    AiService,
    CallPageLinkService,
    type AiEntityDto,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    CallReportSmartResolverService,
    type CallReportSmartInfo,
} from '@lib/call-lib/call-report/services/call-report-smart-resolver.service';
import { PBXService } from '@lib/pbx/pbx.service';
import { AgentAnalysisTimelineWriter } from '../../agent-gate/services/agent-analysis-timeline.writer';
import {
    pendingCardNoteOf,
    type PendingCardNote,
} from './conversation-early-card.util';
import { earlyRecordsOf, mainRowOf } from './conversation-early.util';
import type { ConversationResolution } from './conversation-source.types';

/** Ранняя запись и то, что для неё ещё не записано в таймлайн карточки. */
interface EarlyCard {
    row: TranscriptionPipelineView;
    pending: PendingCardNote | null;
}

/**
 * След в Битриксе у ранних записей разговора из нескольких записей — после
 * того, как разбор главной записи записан и ранние помечены:
 *  - у ранней записи есть карточка «AI-анализ звонков» (она осталась от
 *    прежнего разбора) — в её таймлайн одна запись «звонок — часть
 *    разговора» со ссылкой на разбор главной; поля карточки не меняются;
 *  - дело звонка ранней записи привязывается к карточке главной записи, чтобы
 *    в ней были все записи разговора.
 * Запись в таймлайн один раз: после неё в пометке ранней записи ставится
 * `cardNoted`. Сбой Битрикса не бросается наружу: разбор и пометки уже
 * записаны, ошибка уходит в журнал.
 *
 * `@Injectable` без bitrix-состояния: инстанс Битрикса берётся у PBXService
 * на вызов и живёт только внутри него.
 */
@Injectable()
export class ConversationEarlyCardService {
    private readonly logger = new Logger(ConversationEarlyCardService.name);

    constructor(
        private readonly ai: AiService,
        private readonly pbxService: PBXService,
        private readonly smartResolver: CallReportSmartResolverService,
        private readonly callPageLinks: CallPageLinkService,
    ) {}

    /**
     * `mainItemId` — карточка главной записи; нет (смарт не установлен, карточка
     * не создана) — дело ранней записи не привязывается, запись в таймлайн
     * ранней карточки идёт как обычно.
     */
    async noteEarlyRecords(
        resolution: ConversationResolution,
        mainItemId: number | null,
    ): Promise<void> {
        try {
            await this.writeNotes(resolution, mainItemId);
        } catch (error) {
            this.logger.error(
                `Разговор из нескольких записей: разбор главной записи ${resolution.mainId} записан, но след в Битриксе у ранних записей не оставлен: ${(error as Error).message}`,
            );
        }
    }

    private async writeNotes(
        resolution: ConversationResolution,
        mainItemId: number | null,
    ): Promise<void> {
        const domain = mainRowOf(resolution)?.domain;
        const early = earlyRecordsOf(resolution);
        if (!domain || early.length === 0) return;
        const smartInfo = await this.smartResolver.resolve(domain);
        if (smartInfo === null) return;
        const stored = await this.ai.findByTranscriptionIds(
            early.map(item => item.row.id),
        );
        const cards = early.map(
            ({ row }): EarlyCard => ({
                row,
                pending: pendingCardNoteOf(this.recordsOf(stored, row)),
            }),
        );
        // Делать нечего: карточки главной нет и в ранние карточки писать нечего.
        if (mainItemId === null && cards.every(card => card.pending === null)) {
            return;
        }
        const pageUrl = await this.callPageLinks
            .urlFor(String(resolution.mainId))
            .catch(() => null);
        const { bitrix } = await this.pbxService.init(domain);
        const writer = new AgentAnalysisTimelineWriter(bitrix, this.logger);
        for (const card of cards) {
            await this.noteCard(
                writer,
                smartInfo,
                card,
                resolution.rows.length,
                pageUrl,
            );
            await this.bindActivity(writer, smartInfo, card.row, mainItemId);
        }
    }

    /** Записи `ais` одной ранней записи. */
    private recordsOf(
        stored: readonly AiEntityDto[],
        row: TranscriptionPipelineView,
    ): AiEntityDto[] {
        return stored.filter(
            record => String(record.transcription_id) === row.id,
        );
    }

    /** Запись в таймлайн карточки ранней записи и признак «записано» в пометке. */
    private async noteCard(
        writer: AgentAnalysisTimelineWriter,
        smartInfo: CallReportSmartInfo,
        card: EarlyCard,
        recordsCount: number,
        pageUrl: string | null,
    ): Promise<void> {
        const { row, pending } = card;
        if (pending === null) return;
        try {
            await writer.writeConversationRecordNote(
                smartInfo,
                row,
                pending.itemId,
                recordsCount,
                pageUrl,
            );
            await this.ai.update(pending.markerId, {
                user_result: { ...pending.mark, cardNoted: true },
            });
        } catch (error) {
            this.logger.warn(
                `Запись ${row.id}: в карточку #${pending.itemId} не записано, что звонок — часть разговора: ${(error as Error).message}`,
            );
        }
    }

    /** Дело звонка ранней записи — к карточке главной; «уже привязано» — успех. */
    private async bindActivity(
        writer: AgentAnalysisTimelineWriter,
        smartInfo: CallReportSmartInfo,
        row: TranscriptionPipelineView,
        mainItemId: number | null,
    ): Promise<void> {
        if (mainItemId === null) return;
        try {
            await writer.bindActivityToItem(smartInfo, row, mainItemId);
        } catch (error) {
            this.logger.warn(
                `Запись ${row.id}: дело звонка не привязано к карточке #${mainItemId}: ${(error as Error).message}`,
            );
        }
    }
}
