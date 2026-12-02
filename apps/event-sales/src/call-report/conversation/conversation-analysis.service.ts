import { Injectable, Logger } from '@nestjs/common';
import {
    AiService,
    readConversationBlock,
    type AiEntityDto,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import type { AgentAnalysisResponseDto } from '../../agent-gate/dto/agent-response.dto';
import { AgentAnalysisIntakeService } from '../../agent-gate/services/agent-analysis-intake.service';
import type { AgentAnalysisIntakeOptions } from '../../agent-gate/services/agent-analysis-intake.types';
import { AgentAnalysisSmartRewriteService } from '../../agent-gate/services/agent-analysis-smart-rewrite.service';
import { LlmPriceResolverService } from '../../agent-gate/services/llm-price-resolver.service';
import { analyzeJobOptions } from '../queue/call-report-analyze-job.options';
import type { CallReportAnalyzeStagePayload } from '../use-cases/call-report-pipeline.use-case';
import { sameConversationRecords } from './conversation-block.util';
import { isClaimedElsewhere } from './conversation-claim';
import { withConversation } from './conversation-dto.util';
import {
    earlyRecordsOf,
    idsOf,
    mainRowOf,
    orderOf,
} from './conversation-early.util';
import { ConversationEarlyCardService } from './conversation-early-card.service';
import { conversationJobId, mainAnalyzePayload } from './conversation-job.util';
import { ConversationMainReplacer } from './conversation-main-replacer';
import { replacedAnalysisOf } from './conversation-old-analysis.util';
import { ConversationRecordMarker } from './conversation-record-marker';
import { resolveForJob } from './conversation-resolve';
import {
    SINGLE_ROUTE,
    type ConversationRoute,
} from './conversation-route.types';
import { ConversationSourceService } from './conversation-source.service';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Первичный разбор звонка из нескольких записей (склейка записей): что
 * конвейеру делать с записью, пометка ранних записей, постановка разбора
 * главной записи и запись разбора главной (в том числе заменой прежнего
 * одиночного разбора). Источник разговора — ConversationSourceService; сам
 * разбор по склеенной расшифровке ведут процессор и конвейер.
 *
 * Режим выключен (по умолчанию) или запись одиночная — `route` отвечает
 * `single`, и конвейер идёт как раньше. Любой сбой новой логики тоже даёт
 * `single`: хуже, чем до склейки, разбор не становится.
 *
 * Состояния на звонок здесь нет: всё, что нужно, приходит аргументами.
 * Битрикс сервису не нужен (карточку переписывает AgentAnalysisSmartRewriteService,
 * инстанс Битрикса он берёт у PBXService на вызов).
 */
@Injectable()
export class ConversationAnalysisService {
    private readonly logger = new Logger(ConversationAnalysisService.name);
    private readonly marker: ConversationRecordMarker;
    private readonly replacer: ConversationMainReplacer;

    constructor(
        private readonly source: ConversationSourceService,
        private readonly ai: AiService,
        private readonly queue: QueueDispatcherService,
        private readonly intake: AgentAnalysisIntakeService,
        rewrite: AgentAnalysisSmartRewriteService,
        llmPrice: LlmPriceResolverService,
        private readonly earlyCards: ConversationEarlyCardService,
    ) {
        this.marker = new ConversationRecordMarker(ai, this.logger);
        this.replacer = new ConversationMainReplacer(
            ai,
            rewrite,
            llmPrice,
            this.logger,
        );
    }

    /**
     * Что делать с записью на стадии ANALYZE (до классификации):
     * - `single` — как раньше (режим выключен — без единого обращения к базе);
     * - `early` — ранняя запись разговора: отдельно не разбирается; у неё
     *   уже есть пометка либо она только что помечена, а разбор главной
     *   записи поставлен в очередь;
     * - `main` — главная запись: разбор по склеенной расшифровке. В задании
     *   есть подтверждённый состав и запись в нём последняя — состав читается
     *   без обращения к модели, не вышло — обычная сборка.
     * Ранняя запись найденного разговора уже входит в другой действующий
     * разговор — `single` (молча не перепомечаем). Любой сбой — `single`.
     */
    async route(
        payload: CallReportAnalyzeStagePayload,
        row: TranscriptionPipelineView,
    ): Promise<ConversationRoute> {
        try {
            if (!(await this.source.isEnabled())) return SINGLE_ROUTE;
            const marked = await this.marker.markOf(row.id);
            if (marked !== null) {
                return {
                    kind: 'early',
                    mainTranscriptionId: String(marked.mainTranscriptionId),
                };
            }
            const resolution = await resolveForJob(this.source, payload, row);
            if (resolution === null) return SINGLE_ROUTE;
            if (
                await isClaimedElsewhere(
                    this.marker,
                    this.logger,
                    payload.domain,
                    resolution,
                )
            ) {
                return SINGLE_ROUTE;
            }
            if (resolution.anchorIsMain) return { kind: 'main', resolution };

            return await this.stopEarly(payload, row, resolution);
        } catch (error) {
            this.logger.warn(
                `Разговор из нескольких записей (${payload.domain}), запись ${row.id}: новая логика не сработала, разбор пойдёт по одной записи: ${(error as Error).message}`,
            );

            return SINGLE_ROUTE;
        }
    }

    /**
     * Записать разбор главной записи по склеенной расшифровке. К разбору
     * добавляются состав разговора (`user_result.conversation`) и расход
     * проверок «это продолжение?». У главной записи уже есть одиночный
     * разбор (или разбор другого состава) — он заменяется; иначе обычный
     * приём. Запись с действующей пометкой ранней записи (состав изменился,
     * она теперь главная) сначала теряет пометку (`superseded`), а её прежний
     * разбор, снятый пометкой, заменяется новым. После записи ранние записи
     * помечаются, а в Битриксе у них остаётся след (ConversationEarlyCardService);
     * сбой пометки или Битрикса не отменяет записанный разбор — ошибка идёт в
     * журнал. `options` — параметры приёма разбора (без карточки и таймлайна
     * у звонка без сделки и при догоне прошлого; приём поверх замещённых
     * записей после повторного распознавания).
     */
    async writeMain(
        transcriptionId: string,
        agentName: string,
        dto: AgentCallAnalysisDto,
        resolution: ConversationResolution,
        options: AgentAnalysisIntakeOptions = {},
    ): Promise<AgentAnalysisResponseDto> {
        const analysis = withConversation(dto, resolution);
        const records = await this.ai.findByTranscriptionIds([transcriptionId]);
        const released = await this.marker.release(transcriptionId, records);
        const written = await this.writeAnalysis(
            transcriptionId,
            agentName,
            analysis,
            resolution,
            { records, released },
            options,
        );
        await this.markEarly(resolution);
        await this.earlyCards.noteEarlyRecords(
            resolution,
            written.smartItemId ?? null,
        );

        return written;
    }

    /**
     * Ранняя запись: разбор главной записи ставится в очередь, затем ранняя
     * помечается. В таком порядке: не удалась постановка — ничего не помечено
     * и запись разберётся отдельно, как раньше.
     */
    private async stopEarly(
        payload: CallReportAnalyzeStagePayload,
        row: TranscriptionPipelineView,
        resolution: ConversationResolution,
    ): Promise<ConversationRoute> {
        const main = mainRowOf(resolution);
        const mainPayload =
            main === undefined
                ? null
                : mainAnalyzePayload(
                      payload,
                      main,
                      resolution.rows.map(item => item.id),
                  );
        if (mainPayload === null) {
            this.logger.warn(
                `Разговор из нескольких записей (${payload.domain}), запись ${row.id}: у главной записи ${resolution.mainId} нет номера активности или сущности — разбор главной не поставить, запись разбирается отдельно`,
            );

            return SINGLE_ROUTE;
        }
        const jobId = conversationJobId(
            payload.domain,
            resolution.mainId,
            idsOf(resolution),
        );
        await this.queue.dispatch(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_ANALYZE,
            mainPayload,
            jobId,
            analyzeJobOptions(),
        );
        await this.marker.mark(
            [{ row, order: orderOf(resolution, row.id) }],
            resolution.mainId,
            idsOf(resolution),
        );
        this.logger.log(
            `Запись ${row.id} — ранняя запись разговора: разбор главной записи ${resolution.mainId} поставлен в очередь (${jobId})`,
        );

        return {
            kind: 'early',
            mainTranscriptionId: String(resolution.mainId),
        };
    }

    /**
     * Замена прежнего разбора главной записи либо обычный приём по склеенному
     * источнику. `records` — записи `ais` главной записи, `released` — её
     * пометка ранней записи только что снята.
     */
    private async writeAnalysis(
        transcriptionId: string,
        agentName: string,
        dto: AgentCallAnalysisDto,
        resolution: ConversationResolution,
        stored: { records: readonly AiEntityDto[]; released: boolean },
        options: AgentAnalysisIntakeOptions,
    ): Promise<AgentAnalysisResponseDto> {
        const main = mainRowOf(resolution);
        const { records } = stored;
        const replaced = replacedAnalysisOf(records, stored.released);
        if (
            main !== undefined &&
            main.id === transcriptionId &&
            main.domain &&
            replaced !== null &&
            (replaced.always ||
                !sameConversationRecords(
                    readConversationBlock(replaced.old.user_result),
                    dto.conversation ?? null,
                ))
        ) {
            return this.replacer.replace({
                row: main,
                agentName,
                dto,
                source: resolution.source,
                old: replaced.old,
                records,
            });
        }

        // Параметров нет — вызов прежний (пятью аргументами).
        return Object.keys(options).length
            ? this.intake.intake(
                  transcriptionId,
                  agentName,
                  dto,
                  null,
                  resolution.source,
                  options,
              )
            : this.intake.intake(
                  transcriptionId,
                  agentName,
                  dto,
                  null,
                  resolution.source,
              );
    }

    /** Пометка ранних записей после записанного разбора главной; сбой — в журнал. */
    private async markEarly(resolution: ConversationResolution): Promise<void> {
        try {
            await this.marker.mark(
                earlyRecordsOf(resolution),
                resolution.mainId,
                idsOf(resolution),
            );
        } catch (error) {
            this.logger.error(
                `Разговор из нескольких записей: разбор главной записи ${resolution.mainId} записан, но ранние записи не помечены: ${(error as Error).message}`,
            );
        }
    }
}
