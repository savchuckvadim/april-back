import { Injectable, Logger } from '@nestjs/common';
import {
    activeConversationMarker,
    AiService,
    pickActiveAnalysis,
    readConversationBlock,
    TranscriptionStoreService,
    type ConversationBlock,
    type ConversationRecordPlacement,
    type ConversationRecordResult,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { CallPageCall } from './call-page-call.resolver';
import type {
    CallPageRoute,
    CallPageShown,
} from './call-page-conversation.types';
import {
    conversationCallSource,
    isConversationRow,
    plainCallSource,
} from './call-page-conversation.util';

/**
 * Разговор страницы: какой звонок показывать по ссылке. Связь оборвалась,
 * менеджер перезвонил — это несколько записей одного разговора; разбор лежит
 * у последней («главной»), а у более ранних записей стоит пометка.
 *
 * - обычный звонок — как всегда, ни одного лишнего чтения;
 * - ссылка на раннюю запись — показывается главная (читаются её строка и
 *   записи `ais`); главной нет, она другого портала или у неё нет
 *   действующего разбора — звонок как есть (страница ответит «разбора нет»);
 * - у главной в разборе есть состав разговора — читаются строки всех
 *   записей и склеиваются; какая-то запись пропала, чужая или не готова —
 *   страница по одной главной записи, в журнал предупреждение.
 *
 * Состояния на запрос нет; Bitrix сервису не нужен.
 */
@Injectable()
export class CallPageConversationService {
    private readonly logger = new Logger(CallPageConversationService.name);

    constructor(
        private readonly transcriptions: TranscriptionStoreService,
        private readonly ais: AiService,
    ) {}

    /** Главная запись разговора для ссылки на раннюю запись; иначе тот же звонок. */
    async route(call: CallPageCall): Promise<CallPageRoute> {
        const marker = activeConversationMarker(call.records);
        if (marker === null) return { call, openedRecord: null };
        const main = await this.loadMain(call, marker);

        return main === null
            ? { call, openedRecord: null }
            : { call: main, openedRecord: marker.order };
    }

    /** Звонок, чьи разбор и отзывы показываются: главная запись или тот же звонок. */
    async mainCall(call: CallPageCall): Promise<CallPageCall> {
        return (await this.route(call)).call;
    }

    /**
     * Что показывать по ссылке: одна запись или склеенный разговор. `view` —
     * как страница видит строки записей (без подписей говорящих, когда
     * разметка на портале выключена); по умолчанию — как в базе.
     */
    async resolve(
        opened: CallPageCall,
        view: (
            row: TranscriptionPipelineView,
        ) => TranscriptionPipelineView = row => row,
    ): Promise<CallPageShown> {
        const { call, openedRecord } = await this.route(opened);
        const block = this.blockOf(call);
        if (block === null) {
            return { call, source: plainCallSource(view(call.row)) };
        }
        const rows = await this.loadRows(call, block);
        if (rows === null) {
            return { call, source: plainCallSource(view(call.row)) };
        }

        return {
            call,
            source: conversationCallSource(rows.map(view), openedRecord),
        };
    }

    /**
     * Состав разговора по ссылке (записи с номерами, расшифровками и делами);
     * обычный звонок — null. Строки записей не читаются: нужен только состав.
     */
    async placements(
        opened: CallPageCall,
    ): Promise<ConversationRecordPlacement[] | null> {
        const { call } = await this.route(opened);

        return this.blockOf(call)?.records ?? null;
    }

    /** Состав разговора из действующего разбора звонка; нет — null. */
    private blockOf(call: CallPageCall): ConversationBlock | null {
        const analysis = pickActiveAnalysis(call.records);

        return analysis === null
            ? null
            : readConversationBlock(analysis.user_result as unknown);
    }

    /** Главная запись ранней: строка и записи `ais`; не годится — null. */
    private async loadMain(
        early: CallPageCall,
        marker: ConversationRecordResult,
    ): Promise<CallPageCall | null> {
        const mainId = String(marker.mainTranscriptionId);
        if (mainId === early.row.id) return null;
        const row = await this.transcriptions
            .findPipelineById(mainId)
            .catch(() => null);
        if (row === null || row.domain !== early.domain) {
            this.warn(early, `главная запись ${mainId} не найдена или чужая`);

            return null;
        }
        const records = await this.ais
            .findByTranscriptionIds([mainId])
            .catch(() => null);
        if (records === null || pickActiveAnalysis(records) === null) {
            this.warn(early, `у главной записи ${mainId} нет разбора`);

            return null;
        }

        return { row, domain: row.domain, records };
    }

    /** Строки всех записей состава в порядке разговора; не вышло — null. */
    private async loadRows(
        main: CallPageCall,
        block: ConversationBlock,
    ): Promise<TranscriptionPipelineView[] | null> {
        const ids = block.records.map(record => String(record.transcriptionId));
        if (!ids.includes(main.row.id)) {
            this.warn(main, 'главной записи нет в составе разговора');

            return null;
        }
        const rows = await Promise.all(
            ids.map(id =>
                id === main.row.id
                    ? main.row
                    : this.transcriptions
                          .findPipelineById(id)
                          .catch(() => null),
            ),
        );
        const ready = rows.filter((row): row is TranscriptionPipelineView =>
            isConversationRow(row, main.domain),
        );
        if (ready.length !== rows.length) {
            this.warn(main, 'запись разговора не найдена, чужая или не готова');

            return null;
        }

        return ready;
    }

    private warn(call: CallPageCall, reason: string): void {
        this.logger.warn(
            `Страница разговора (${call.domain}), запись ${call.row.id}: ${reason}; ответ как для одиночной записи`,
        );
    }
}
