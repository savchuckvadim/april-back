import { Injectable } from '@nestjs/common';
import {
    readConversationBlock,
    TranscriptionStoreService,
} from '@lib/call-lib';
import { ConversationSourceService } from './conversation-source.service';
import {
    restoreConversation,
    type RestoredConversation,
} from './conversation-restore.util';

/** Запись `ais` разбора в объёме, нужном восстановлению разговора. */
export interface ConversationAnalysisRecordView {
    transcription_id: string | null;
    /** Разбор, как его сохранил приём (с блоком `conversation`, если запись — главная). */
    user_result: unknown;
}

/**
 * Разговор по записи `ais` разбора — для тех, у кого строки расшифровки в
 * руках нет (ночное дописывание полей карточек). Блока `conversation` в
 * разборе нет — `null`, и обращений к базе нет; блок есть — читается строка
 * главной записи и по составу восстанавливается источник
 * (ConversationSourceService.restore, без обращения к модели).
 *
 * Состояния на звонок нет; Bitrix сервису не нужен.
 */
@Injectable()
export class ConversationRecordSourceService {
    constructor(
        private readonly transcriptions: TranscriptionStoreService,
        private readonly source: ConversationSourceService,
    ) {}

    async forAnalysis(
        record: ConversationAnalysisRecordView,
    ): Promise<RestoredConversation | null> {
        if (
            !record.transcription_id ||
            readConversationBlock(record.user_result) === null
        ) {
            return null;
        }
        const row = await this.transcriptions.findPipelineById(
            record.transcription_id,
        );

        return restoreConversation(this.source, row, record.user_result);
    }
}
