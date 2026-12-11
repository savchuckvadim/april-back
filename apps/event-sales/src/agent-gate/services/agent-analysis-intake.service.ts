import {
    Injectable,
    Logger,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { PBXService } from '@lib/pbx/pbx.service';
import {
    AiService,
    CallPageLinkService,
    CONVERSATION_RECORD_TYPE,
    isSupersededRecord,
    pickActiveAnalysis,
    TranscriptionPipelineView,
    TranscriptionStoreService,
} from '@lib/call-lib';
import { CallReportSmartResolverService } from '@lib/call-lib/call-report/services/call-report-smart-resolver.service';
import { CallReportSmartWriterService } from '@lib/call-lib/call-report/services/call-report-smart-writer.service';
import { CallReportDealFamilyService } from '@lib/call-lib/call-report/services/call-report-deal-family.service';
import { CallReportDealVerifyService } from '@lib/call-lib/call-report/services/call-report-deal-verify.service';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { AgentAnalysisResponseDto } from '../dto/agent-response.dto';
import {
    AGENT_ANALYSIS_TYPE,
    CALL_CLASSIFY_TYPE,
} from './agent-call-package.service';
import {
    AgentAnalysisIntakeOptions,
    AnalysisEvidenceSource,
    SmartItemWriteResult,
} from './agent-analysis-intake.types';
import {
    durationSecOf,
    prepareAgentAnalysis,
} from './agent-analysis-prepare.util';
import { AgentAnalysisSmartInputAssembler } from './agent-analysis-smart-input.assembler';
import { buildAgentAnalysisRecord } from './agent-analysis-smart-input.mapper';
import { AgentAnalysisTimelineWriter } from './agent-analysis-timeline.writer';
import {
    analysisUsageColumns,
    AnalysisUsageColumns,
} from './agent-analysis-usage.util';
import { AgentAnalysisRulesTagService } from './agent-analysis-rules-tag.service';
import { versionsWithoutRules } from './agent-analysis-rules-tag.util';
import { AgentSpeakerLabelsService } from './agent-speaker-labels.service';
import { LlmPriceResolverService } from './llm-price-resolver.service';

/**
 * Приём результата глубокого анализа от внешнего агента:
 * 1) запись анализа в ais (provider = имя агента по ключу);
 * 2) создание элемента смарт-процесса «AI-анализ звонков» со связями
 *    (сделка/компания/контакт) и всеми полями анализа;
 * 3) привязка элемента к ais (report_item_id, in_report).
 *
 * Если смарт не установлен на портале — анализ сохраняется только в БД
 * (graceful: конвейер не падает, клиент ставит смарт позже).
 *
 * Оркестратор (лимит файла): нормализация — agent-analysis-normalize,
 * риск-флаги — agent-analysis-risk, сборка входа писателя (CRM-контекст,
 * связи, раскладка) — smart-input.assembler (общая с дописыванием полей),
 * таймлайны — timeline.writer, расход модели — agent-analysis-usage
 * (колонки tokens_count / price по цене портала llm_price_per_1k).
 */
@Injectable()
export class AgentAnalysisIntakeService {
    private readonly logger = new Logger(AgentAnalysisIntakeService.name);

    constructor(
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly aiService: AiService,
        private readonly pbxService: PBXService,
        private readonly smartResolver: CallReportSmartResolverService,
        private readonly dealFamily: CallReportDealFamilyService,
        private readonly dealVerify: CallReportDealVerifyService,
        private readonly llmPrice: LlmPriceResolverService,
        private readonly callPageLinks: CallPageLinkService,
        @Optional() private readonly speakerLabels?: AgentSpeakerLabelsService,
        @Optional() private readonly rulesTags?: AgentAnalysisRulesTagService,
    ) {}

    /**
     * `source` — склейка записей: сегменты и длительность всего разговора
     * для сверки цитат вместо строки записи (не передан — по строке записи).
     * `options` — без карточки и таймлайна (`skipCard`) и приём поверх
     * замещённых записей после повторного распознавания (`ignoreSuperseded`).
     */
    async intake(
        transcriptionId: string,
        agentName: string,
        dto: AgentCallAnalysisDto,
        allowedDomains: string[] | null = null,
        source: AnalysisEvidenceSource | null = null,
        options: AgentAnalysisIntakeOptions = {},
    ): Promise<AgentAnalysisResponseDto> {
        const row =
            await this.transcriptionStore.findPipelineById(transcriptionId);
        if (!row.domain) {
            throw new NotFoundException(
                `У транскрипции ${transcriptionId} нет домена — пакет некорректен`,
            );
        }
        // Изоляция порталов: чужой звонок для этого ключа не существует.
        if (
            allowedDomains &&
            !allowedDomains.includes(row.domain.toLowerCase())
        ) {
            throw new NotFoundException(
                `Транскрипция ${transcriptionId} не найдена`,
            );
        }
        // Разбор извне — по правилам портала: тип звонка («один холодный
        // звонок»: call — это cold) и метка правил только из известных
        // правил, включённых у портала (иначе страховка сработала бы зря).
        if (options.verifyRulesTag && this.rulesTags) {
            dto = await this.rulesTags.external(
                row.domain,
                transcriptionId,
                dto,
            );
        } else if (options.verifyRulesTag && dto.versions?.rules) {
            dto = { ...dto, versions: versionsWithoutRules(dto.versions) };
        }

        // Нормализация и таймкоды цитат (П6) в пределах записи — общий
        // шаг с переразбором истории (agent-analysis-prepare.util). Без
        // склейки — строка записи так, как её видел внешний агент в пакете
        // (подписи говорящих — по настройке портала): по ней и метка разбора.
        const seen = source ? null : await this.speakerLabels?.rowOf(row);
        dto = prepareAgentAnalysis(
            transcriptionId,
            agentName,
            dto,
            source ? source.durationSec : durationSecOf(row),
            this.logger,
            source ? source.segments : (seen ?? row).segments,
        );

        // Идемпотентность: ретрай push-back (потерянный ответ, повтор скилла)
        // не должен плодить дубликаты ais-записей и смарт-элементов.
        // Предпочитается АКТИВНАЯ запись (после переразбора старая —
        // superseded); замещённая без преемника тоже держит идемпотентность —
        // кроме повторного распознавания: там старые записи замещены
        // нарочно, и новый разбор должен лечь рядом (ignoreSuperseded).
        const found = await this.aiService.findByTranscriptionIds([row.id]);
        const records = options.ignoreSuperseded
            ? found.filter(record => !isSupersededRecord(record))
            : found;
        // Запись уже помечена ранней в разговоре из нескольких записей: её
        // разбор у главной записи, одиночный не пишется (без записи и карточки).
        const marked = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);
        if (marked) {
            this.logger.log(
                `Запись ${row.id} — часть разговора из нескольких записей: одиночный разбор не записывается`,
            );
            return {
                aiId: String(marked.id),
                smartItemId: null,
                smartInstalled: false,
            };
        }
        const existing =
            pickActiveAnalysis(records) ??
            records.find(record => record.type === AGENT_ANALYSIS_TYPE);
        if (existing) {
            return options.skipCard
                ? {
                      aiId: String(existing.id),
                      smartItemId: existing.report_item_id
                          ? Number(existing.report_item_id)
                          : null,
                      smartInstalled: Boolean(existing.report_item_id),
                  }
                : this.completeExisting(existing, row, agentName, dto);
        }

        // Кросс-валидация: расхождение типа звонка агента с дешёвым
        // классификатором конвейера — маркер качества обоих (копится в
        // user_result для мониторинга, поведение не меняет: тип агента —
        // финальный, он видел полный контекст).
        const classifierCallType =
            records.find(
                record => record.type === CALL_CLASSIFY_TYPE && record.result,
            )?.result ?? null;
        const classifierMismatch =
            classifierCallType !== null && classifierCallType !== dto.callType;
        if (classifierMismatch) {
            this.logger.log(
                `Тип звонка: классификатор=${classifierCallType}, агент=${dto.callType} (transcription ${row.id})`,
            );
        }

        const aiRecord = await this.aiService.create(
            buildAgentAnalysisRecord({
                row,
                agentName,
                dto,
                classifierCallType,
                classifierMismatch,
                usage: await this.usageColumns(row.domain, dto),
            }),
        );

        // Без карточки и таймлайна (звонок без сделки и лида, догон прошлого):
        // разбор остаётся только в базе, молча — это не сбой.
        const written = options.skipCard
            ? null
            : await this.writeSmartItem(row, agentName, dto);
        if (written) {
            await this.attachSmartItem(String(aiRecord.id), row, written, dto);
        }
        if (!options.skipCard) {
            await this.duplicateToTimeline(row, dto, written?.managerId).catch(
                error =>
                    this.logger.warn(
                        `Дубль анализа в таймлайн не записан: ${(error as Error).message}`,
                    ),
            );
        }

        return {
            aiId: String(aiRecord.id),
            smartItemId: written?.itemId ?? null,
            smartInstalled: written !== null,
        };
    }

    /**
     * Колонки расхода ais по учёту токенов разбора и цене портала; без
     * учёта (внешний агент старого контракта) — пусто, цена не читается.
     */
    private async usageColumns(
        domain: string,
        dto: AgentCallAnalysisDto,
    ): Promise<AnalysisUsageColumns> {
        if (!dto.usage) return {};
        return analysisUsageColumns(
            dto.usage,
            await this.llmPrice.resolvePricing(domain),
        );
    }

    /**
     * Повторный push-back по уже проанализированному звонку: новую ais-запись
     * не создаём; если смарт-элемента ещё нет (смарт не был установлен) —
     * доливаем его сейчас и привязываем к существующей записи.
     */
    private async completeExisting(
        existing: { id: string; report_item_id?: string | null },
        row: TranscriptionPipelineView,
        agentName: string,
        dto: AgentCallAnalysisDto,
    ): Promise<AgentAnalysisResponseDto> {
        if (existing.report_item_id) {
            this.logger.log(
                `Повторный push-back по транскрипции ${row.id} — возвращаю существующий анализ`,
            );
            return {
                aiId: String(existing.id),
                smartItemId: Number(existing.report_item_id),
                smartInstalled: true,
            };
        }

        const written = await this.writeSmartItem(row, agentName, dto);
        if (written) {
            await this.attachSmartItem(String(existing.id), row, written, dto);
        }
        return {
            aiId: String(existing.id),
            smartItemId: written?.itemId ?? null,
            smartInstalled: written !== null,
        };
    }

    /** Связка ais ↔ элемент и таймлайн элемента — общий хвост обеих веток. */
    private async attachSmartItem(
        aiId: string,
        row: TranscriptionPipelineView,
        written: SmartItemWriteResult,
        dto: AgentCallAnalysisDto,
    ): Promise<void> {
        await this.aiService
            .update(aiId, {
                report_item_id: String(written.itemId),
                // Поля не записались — in_report = false: кандидат для
                // дописывания полей (ночной крон / кнопка в админке).
                in_report: written.fieldsWritten !== false,
            })
            .catch(error =>
                this.logger.warn(
                    `ais.report_item_id не обновлён: ${(error as Error).message}`,
                ),
            );
        await this.writeSmartElementTimeline(row, written, dto).catch(error =>
            this.logger.warn(
                `Таймлайн смарт-элемента не записан: ${(error as Error).message}`,
            ),
        );
    }

    /** Создание смарт-элемента; null — смарт не установлен на портале. */
    private async writeSmartItem(
        row: TranscriptionPipelineView,
        agentName: string,
        dto: AgentCallAnalysisDto,
    ): Promise<SmartItemWriteResult | null> {
        const domain = row.domain as string;
        const smartInfo = await this.smartResolver.resolve(domain);
        if (!smartInfo) {
            this.logger.warn(
                `Смарт не установлен на ${domain} — анализ сохранён только в БД`,
            );
            return null;
        }

        const { bitrix } = await this.pbxService.init(domain);
        const writer = new CallReportSmartWriterService(bitrix, smartInfo);
        const assembler = new AgentAnalysisSmartInputAssembler(
            bitrix,
            this.logger,
            {
                aiService: this.aiService,
                dealFamily: this.dealFamily,
                dealVerify: this.dealVerify,
            },
        );
        const { input, managerId, activity } = await assembler.assemble(
            domain,
            row,
            agentName,
            dto,
        );

        try {
            const itemId = await writer.addItem(input);
            return {
                itemId,
                managerId,
                activity,
                fieldsWritten: !writer.lastUpdateFailure,
            };
        } catch (error) {
            // { telegram: true } — форс-алерт админам (транспорт логгера)
            this.logger.error(
                `Смарт-элемент НЕ создан (${domain}, transcription ${row.id}): ${(error as Error).message}`,
                { telegram: true, domain, transcriptionId: row.id },
            );
            throw error;
        }
    }

    /** Таймлайн элемента — под тем же смартом и инстансом Битрикса домена. */
    private async writeSmartElementTimeline(
        row: TranscriptionPipelineView,
        written: SmartItemWriteResult,
        dto: AgentCallAnalysisDto,
    ): Promise<void> {
        const domain = row.domain as string;
        const smartInfo = await this.smartResolver.resolve(domain);
        if (!smartInfo) return;
        const { bitrix } = await this.pbxService.init(domain);
        await new AgentAnalysisTimelineWriter(
            bitrix,
            this.logger,
        ).writeSmartElement(
            smartInfo,
            row,
            written,
            dto,
            await this.callPageUrl(row),
        );
    }

    /** Дубль разбора в таймлайн сущности-владельца звонка (сделка/лид). */
    private async duplicateToTimeline(
        row: TranscriptionPipelineView,
        dto: AgentCallAnalysisDto,
        managerId: number | undefined,
    ): Promise<void> {
        if (!row.domain || !row.entityId) return;
        const { bitrix } = await this.pbxService.init(row.domain);
        await new AgentAnalysisTimelineWriter(
            bitrix,
            this.logger,
        ).duplicateToEntity(row, dto, managerId, await this.callPageUrl(row));
    }

    /** Адрес страницы разбора звонка; сбой — без ссылки, разбор пишется. */
    private callPageUrl(
        row: TranscriptionPipelineView,
    ): Promise<string | null> {
        return this.callPageLinks.urlFor(row.id).catch(() => null);
    }
}
