import {
    stitchConversation,
    type TranscriptionPipelineView,
    type TranscriptionStoreService,
} from '@lib/call-lib';
import {
    planConversationChain,
    type ConversationCandidate,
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
    formatConversationLog,
    formatConversationSpendLog,
    type ConversationSpendKind,
} from './conversation-log.util';
import type { ConversationRowReader } from './conversation-row-reader';
import {
    conversationChainOptionsOf,
    conversationQueryOf,
    isUsableRow,
    toChainCandidates,
    usableRowsAround,
} from './conversation-rows.util';
import { CONVERSATION_MAX_RECORDS } from './conversation.const';
import { CONVERSATION_MIN_RECORDS } from './conversation-service.const';
import type { ConversationSettings } from './conversation-settings.util';
import type { ConversationResolution } from './conversation-source.types';
import {
    conversationSourceOf,
    recordSourceOf,
} from './conversation-source.util';

/**
 * Сборка разговора для первичного разбора (склейка записей): якорь →
 * кандидаты из хранилища (по сущности якоря или, если перезвон из другой
 * карточки не выключен, по менеджеру) → цепочка (одна и та же от любой её
 * записи) → проверка пар моделью → склейка.
 *
 * Режим перезвона из другой карточки:
 * - `off` — кандидаты только своей сущности, как до него;
 * - `shadow` — склеивается цепочка своей сущности, а пары якоря с соседями
 *   других карточек проверяются моделью только для журнала;
 * - `on` — склеивается цепочка со сцепленными записями других карточек.
 *
 * Не `@Injectable`: создаётся сервисом, состояния на звонок нет (ответы и
 * счётчики — в ConversationCheckRun, свой на каждый вызов). Bitrix не нужен.
 */
export class ConversationAssembler {
    constructor(
        private readonly transcriptions: Pick<
            TranscriptionStoreService,
            'findConversationCandidates'
        >,
        private readonly reader: ConversationRowReader,
        private readonly gateway: ConversationGateway,
        private readonly cache: ConversationCheckCache,
        private readonly logger: ConversationLogger,
    ) {}

    /** Разговор с записью `anchorId`; склейки нет — null. */
    async assemble(
        domain: string,
        anchorId: number,
        settings: ConversationSettings,
    ): Promise<ConversationResolution | null> {
        const anchor = await this.reader.read(anchorId);
        const query =
            anchor === null
                ? null
                : conversationQueryOf(anchor, settings.otherEntityMode);
        if (anchor === null || query === null) return null;

        const stored = await this.transcriptions.findConversationCandidates(
            domain,
            query,
        );
        const chain = planConversationChain(
            anchorId,
            toChainCandidates(stored),
            conversationChainOptionsOf(settings),
        );
        this.noteOverlong(domain, anchorId, chain.overlongLength);
        const newRun = (): ConversationCheckRun =>
            new ConversationCheckRun(
                this.gateway,
                this.cache,
                this.logger,
                domain,
                entityNamesOf(stored),
            );
        if (settings.otherEntityMode === 'shadow') {
            // Своя проверка: расход тени — только в журнал, не в разбор.
            const shadowRun = newRun();
            await this.shadow(shadowRun, chain, anchor);
            this.noteSpend(domain, anchorId, shadowRun, 'shadow');
        }
        const run = newRun();
        const applied =
            settings.otherEntityMode === 'on'
                ? chain.records
                : chain.ownRecords;
        const resolution =
            applied.length < CONVERSATION_MIN_RECORDS
                ? null
                : await this.confirmAndStitch(domain, anchor, applied, run);
        if (resolution === null) this.noteSpend(domain, anchorId, run, 'miss');

        return resolution;
    }

    /**
     * Соседние записи проверяются моделью, подтверждённые склеиваются. Меньше
     * двух подтверждённых записей — `null`.
     */
    private async confirmAndStitch(
        domain: string,
        anchor: TranscriptionPipelineView,
        applied: readonly ConversationCandidate[],
        run: ConversationCheckRun,
    ): Promise<ConversationResolution | null> {
        const anchorId = Number(anchor.id);
        const rows = await this.reader.readMany(
            applied.map(candidate => candidate.transcriptionId),
            anchor,
        );
        const around = usableRowsAround(
            rows,
            applied.findIndex(item => item.transcriptionId === anchorId),
        );
        if (around === null) return null;
        const { from, to } = await run.confirmAround(
            around.rows,
            around.anchorIndex,
        );
        const confirmed = around.rows.slice(from, to + 1);
        if (confirmed.length < CONVERSATION_MIN_RECORDS) return null;

        const stitched = stitchConversation(confirmed.map(recordSourceOf));
        const { records } = stitched;
        this.logger.log(
            formatConversationLog({
                domain,
                transcriptionIds: records.map(record => record.transcriptionId),
                gapsSec: records.slice(1).map(record => record.gapSec),
                requests: run.requestsSent,
                cacheHits: run.cacheHits,
            }),
        );
        const mainId = records[records.length - 1].transcriptionId;

        return {
            rows: confirmed,
            mainId,
            anchorIsMain: mainId === anchorId,
            source: conversationSourceOf(stitched),
            completions: run.completions,
        };
    }

    /**
     * Теневой режим: якорь и его соседи по сцепке из других карточек
     * проверяются моделью только для журнала. Строки соседей читаются лишь
     * тогда, когда пара стала кандидатом.
     */
    private async shadow(
        run: ConversationCheckRun,
        chain: ConversationChain,
        anchor: TranscriptionPipelineView,
    ): Promise<void> {
        const index = chain.records.findIndex(
            item => item.transcriptionId === Number(anchor.id),
        );
        if (index === -1) return;
        const entity = chain.records[index].entity;
        for (const neighbour of [index - 1, index + 1]) {
            const other = chain.records[neighbour];
            if (other === undefined || other.entity === entity) continue;
            const row = await this.reader.read(other.transcriptionId);
            if (!isUsableRow(row) || !isUsableRow(anchor)) continue;
            await (neighbour < index
                ? run.shadowCheck(row, anchor)
                : run.shadowCheck(anchor, row));
        }
    }

    /**
     * Расход проверок, который не попадёт в разбор, — строкой в журнал:
     * `miss` — склейки нет, `shadow` — теневые проверки. Проверок не было —
     * строки нет.
     */
    private noteSpend(
        domain: string,
        anchorId: number,
        run: ConversationCheckRun,
        kind: ConversationSpendKind,
    ): void {
        if (run.requestsSent + run.cacheHits === 0) return;
        this.logger.log(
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

    /** Цепочка своей сущности длиннее предела — строка в журнал. */
    private noteOverlong(
        domain: string,
        anchorId: number,
        length: number | null,
    ): void {
        if (length === null) return;
        this.logger.log(
            `Разговор из нескольких записей (${domain}): рядом с записью ${anchorId} ${length} записей подряд, больше ${CONVERSATION_MAX_RECORDS} — это не разговор, запись разбирается отдельно`,
        );
    }
}
