import { Process, Processor } from '@nestjs/bull';
import { annotateCallContext, CallSource } from '@lib/core/call-context';
import { callReportJobCallContext } from './call-report-job-context';
import { analyzeJobOptions } from './call-report-analyze-job.options';
import { Logger, Optional } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import {
    buildDedupKey,
    CallReportBaseItemService,
    CallTypeRegistryService,
    TranscriptionStoreService,
    TranscriptionPipelineView,
    PortalStubTranscriptError,
    YandexCallBusyError,
    YandexSubmitLimitError,
} from '@lib/call-lib';
import { AgentAnalysisIntakeService } from '../../agent-gate/services/agent-analysis-intake.service';
import { CALL_ANALYSIS_FOCUS_PARTS } from '../../agent-gate/dto/agent-analysis-request.dto';
import { CallAnalysisRepairStore } from '../services/call-analysis-repair.store';
import type { AgentAnalysisIntakeOptions } from '../../agent-gate/services/agent-analysis-intake.types';
import { hasCardOf } from '../use-cases/call-entity.util';
import {
    reanalysisScopeLabel,
    type FactsCatchupJobData,
    type ReanalysisQueueJobData,
    type SmartBackfillJobData,
} from '@lib/sales-ai-analytics';
import {
    CallReportFactsCatchupUseCase,
    type CallReportFactsCatchupResult,
} from '../use-cases/call-report-facts-catchup.use-case';
import {
    CallReportReanalyzeUseCase,
    type CallReportReanalyzeResult,
} from '../use-cases/call-report-reanalyze.use-case';
import {
    CallReportSmartBackfillUseCase,
    type CallReportSmartBackfillResult,
} from '../use-cases/call-report-smart-backfill.use-case';
import {
    CallReportRetestUseCase,
    type CallReportRetestJobData,
    type CallReportRetestResult,
} from '../use-cases/call-report-retest.use-case';
import { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    buildAnalysisVersions,
    methodologyTagOf,
    rulesTagOf,
    buildRegistryHash,
    CALL_REPORT_REGISTRY_BUILTIN,
} from '../contracts/call-report-versions.const';
import { coldSingleCallTypeOf } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { analysisRulesTypeShiftNotes } from '../analysis-rules/analysis-rules.util';
import { analysisWithRules } from '../../agent-gate/services/agent-analysis-rules.util';
import { CLASSIFY_ESCALATION_CONFIDENCE } from '../services/call-classify-step.service';
import { CallReportAlertService } from '../services/call-report-alert.service';
import { CallComplianceReviewService } from '../services/call-compliance-review.service';
import {
    CallContextBuilderService,
    CallPassport,
} from '../services/call-context-builder.service';
import { passportWithoutConversationRecords } from '../services/call-context-history-conversation.util';
import { CallDeepAnalysisService } from '../services/call-deep-analysis.service';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import { CallReportListLinkService } from '../services/call-report-list-link.service';
import { ConversationAnalysisService } from '../conversation/conversation-analysis.service';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import { addCompletionsUsage } from '../conversation/conversation-usage.util';
import type { AnalysisEvidenceSource } from '../../agent-gate/services/agent-analysis-intake.types';
import { deepAnalysisInputOf } from '../speaker-labels/speaker-labels-deep-input';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import {
    CallReportAnalyzeStagePayload,
    CallReportJobPayload,
    CallReportPipelineUseCase,
} from '../use-cases/call-report-pipeline.use-case';
import {
    isTextOnlyRetranscribe,
    textOnlyRetranscribeNote,
} from '../use-cases/call-retranscribe-text-only.util';

/**
 * Concurrency стадий читается на этапе декорации класса, поэтому только
 * из process.env:
 * - CALL_REPORT_CONCURRENCY — @Process стадии TRANSCRIBE (default 3);
 * - CALL_REPORT_ANALYZE_CONCURRENCY — @Process стадии ANALYZE (default 2).
 *
 * Это не потолок стадии. Bull (пакет bull, не BullMQ) складывает
 * concurrency всех @Process одной очереди в общий пул, и любой воркер пула
 * берёт задание любого имени: при значениях по умолчанию здесь шесть
 * @Process (1+1+1+1+3+2) — до 9 заданий CALL_REPORT одновременно, в том
 * числе до 9 ANALYZE разом. Разбор — 3–4 фокус-прохода и синтез, без
 * ограничителя это до 27–36 запросов к модели на ключ одного портала.
 *
 * Внешние сервисы держат свои ограничители, а не эти числа: транскрибацию —
 * TranscriptionRouterService (TRANSCRIPTION_*_CONCURRENCY), GigaChat и
 * Cloud.ru — семафоры провайдеров (GIGACHAT_CONCURRENCY,
 * CLOUDRU_CONCURRENCY), запросы к модели VibeCode — ограничитель адаптера
 * шлюза VibecodeStructuredAdapter (пределы на ключ портала и на процесс —
 * «Настройки приложения» в админке, группа «Разборы звонков»; 11.11.2026).
 */
function resolveConcurrency(envName: string, fallback: number): number {
    const parsed = Number.parseInt(process.env[envName] ?? '', 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

/**
 * Воркер очереди CALL_REPORT, две стадии отдельными джобами:
 *
 * 1. TRANSCRIBE (аудио → текст) — по завершении ставит джоб ANALYZE;
 * 2. ANALYZE (классификация + LLM + персист + таймлайн).
 *
 * Так транскрибация звонка N+1 идёт параллельно с анализом звонка N —
 * конвейер не простаивает на самой долгой операции.
 *
 * Обратная совместимость: джоб ANALYZE без transcriptionId (поставлен
 * кодом до разбивки на стадии) прогоняется целиком через execute().
 *
 * Ошибка пробрасывается в Bull для ретрая; Telegram-алерт — только на
 * последней попытке ({ telegram: true } — транспорт логгера).
 */
@Processor(QueueNames.CALL_REPORT)
export class CallReportProcessor {
    private readonly logger = new Logger(CallReportProcessor.name);

    constructor(
        private readonly pipeline: CallReportPipelineUseCase,
        private readonly queueDispatcher: QueueDispatcherService,
        private readonly baseItem: CallReportBaseItemService,
        private readonly deepAnalysis: CallDeepAnalysisService,
        private readonly focusAnalysis: CallFocusAnalysisService,
        private readonly contextBuilder: CallContextBuilderService,
        private readonly analysisIntake: AgentAnalysisIntakeService,
        private readonly complianceReview: CallComplianceReviewService,
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly settingsService: CallReportSettingsService,
        private readonly listLinker: CallReportListLinkService,
        private readonly callTypeRegistry: CallTypeRegistryService,
        private readonly alerts: CallReportAlertService,
        @Optional() private readonly retest?: CallReportRetestUseCase,
        @Optional() private readonly reanalyze?: CallReportReanalyzeUseCase,
        @Optional()
        private readonly smartBackfill?: CallReportSmartBackfillUseCase,
        @Optional()
        private readonly factsCatchup?: CallReportFactsCatchupUseCase,
        @Optional() private readonly repairStore?: CallAnalysisRepairStore,
        @Optional()
        private readonly conversationAnalysis?: ConversationAnalysisService,
        @Optional() private readonly speakerLabels?: SpeakerLabelsService,
    ) {}

    /**
     * Догон фактов v3.1 в старых разборах (этап B4): один короткий вызов
     * модели по расшифровке, факты дописываются в активную запись разбора,
     * оценки не трогаются, Битрикс не вызывается; при остатке кандидатов
     * use-case сам ставит продолжение. Ставит админ-ручка
     * admin/ai-analytics/facts-catchup (dryRun — тоже через джобу).
     */
    @Process(JobNames.CALL_REPORT_FACTS_CATCHUP)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_FACTS_CATCHUP}`,
        'Очередь: догон фактов разборов',
    )
    async handleFactsCatchup(
        job: Job<FactsCatchupJobData>,
    ): Promise<CallReportFactsCatchupResult> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        if (!this.factsCatchup) {
            throw new Error(
                'Догон фактов не подключён: нет провайдера CallReportFactsCatchupUseCase',
            );
        }
        const { domain, from, to, part, dryRun } = job.data;
        this.logger.log(
            `CALL_REPORT_FACTS_CATCHUP: ${domain} ${from}..${to} часть ${part ?? 1}` +
                (dryRun ? ' (dry-run)' : ''),
        );
        return this.factsCatchup.execute(job.data);
    }

    /**
     * Дописывание полей карточек разборов из ais без вызова модели:
     * ставят админ-ручка admin/ai-analytics/smart-backfill и ночной крон
     * (режим pending); при остатке кандидатов use-case сам ставит
     * продолжение.
     */
    @Process(JobNames.CALL_REPORT_SMART_BACKFILL)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_SMART_BACKFILL}`,
        'Очередь: дописывание карточек разборов',
    )
    async handleSmartBackfill(
        job: Job<SmartBackfillJobData>,
    ): Promise<CallReportSmartBackfillResult> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        if (!this.smartBackfill) {
            throw new Error(
                'Дописывание полей карточек не подключено: нет провайдера CallReportSmartBackfillUseCase',
            );
        }
        const { domain, mode, from, to, part, dryRun } = job.data;
        this.logger.log(
            `CALL_REPORT_SMART_BACKFILL: ${domain} ${mode} ${from}..${to} часть ${part ?? 1}` +
                (dryRun ? ' (dry-run)' : ''),
        );

        return this.smartBackfill.execute(job.data);
    }

    /**
     * Переразбор истории текущей версией промпта (этап 1B плана
     * 2026-10-19-ai-focus-plan): кандидаты по сериям версий, новая запись
     * agent-analysis + superseded старой, Битрикс не трогается; при
     * остатке кандидатов use-case сам ставит продолжение. Ставит админ-ручка
     * admin/ai-analytics/reanalyze (и dryRun — тоже через джобу), режим по
     * списку транскрипций — admin/ai-analytics/reanalyze-calls.
     */
    @Process(JobNames.CALL_REPORT_REANALYZE)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_REANALYZE}`,
        'Очередь: переразбор звонков',
    )
    async handleReanalyze(
        job: Job<ReanalysisQueueJobData>,
    ): Promise<CallReportReanalyzeResult> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        if (!this.reanalyze) {
            throw new Error(
                'Переразбор истории не подключён: нет провайдера CallReportReanalyzeUseCase',
            );
        }
        const { domain, part, dryRun } = job.data;
        this.logger.log(
            `CALL_REPORT_REANALYZE: ${domain} ${reanalysisScopeLabel(job.data)} часть ${part ?? 1}` +
                (dryRun ? ' (dry-run)' : ''),
        );

        return this.reanalyze.execute(job.data);
    }

    /**
     * Test-retest оценщика (Фаза 3 AI-аналитики, П7): повторный разбор
     * выборки той же версией промпта и отчёт согласия — по ручке админки
     * golden-set/run. Без провайдера джоба падает с понятной причиной.
     */
    @Process(JobNames.CALL_REPORT_RETEST)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_RETEST}`,
        'Очередь: повторный разбор выборки',
    )
    async handleRetest(
        job: Job<CallReportRetestJobData>,
    ): Promise<CallReportRetestResult> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        if (!this.retest) {
            throw new Error(
                'Срез test-retest не подключён: нет провайдера CallReportRetestUseCase',
            );
        }
        this.logger.log(`CALL_REPORT_RETEST: ${job.data.domain}`);

        return this.retest.execute(job.data);
    }

    /** Имя аналитика в ais-записях и в поле смарта «Имя агента-аналитика». */
    private static readonly ANALYZER_NAME = 'call-report-analyzer';

    @Process({
        name: JobNames.CALL_REPORT_TRANSCRIBE,
        concurrency: resolveConcurrency('CALL_REPORT_CONCURRENCY', 3),
    })
    @CallSource(
        `queue:${JobNames.CALL_REPORT_TRANSCRIBE}`,
        'Очередь: распознавание звонка',
    )
    async handleTranscribe(job: Job<CallReportJobPayload>): Promise<void> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        const { domain, activityId } = job.data;
        this.logger.log(
            `TRANSCRIBE: ${domain}, activity ${activityId} (job ${job.id})`,
        );
        try {
            const result = await this.pipeline.executeTranscribe(job.data);
            // «Только расшифровка»: разбор обновит переразбор по списку.
            if (isTextOnlyRetranscribe(job.data)) {
                this.logger.log(
                    textOnlyRetranscribeNote(result.transcriptionId),
                );
                return;
            }
            await this.dispatchAnalyze(job.data, result.transcriptionId);
        } catch (error) {
            // Звонок уже распознаёт другой запуск (замок стража Яндекса): он
            // сам сохранит текст и поставит ANALYZE — это задание лишнее.
            // Лимит отправок исчерпан: тревогу один раз уже дал страж,
            // строка в error. Портал отдал заглушку вместо записи: строка в
            // error, звонок возьмёт сканер (счёт и тревога — у стража).
            // Во всех случаях — без тревоги и ретрая Bull.
            if (
                error instanceof YandexCallBusyError ||
                error instanceof YandexSubmitLimitError ||
                error instanceof PortalStubTranscriptError
            ) {
                this.logger.warn(`TRANSCRIBE пропущен: ${error.message}`);
                return;
            }
            this.reportFailure('TRANSCRIBE', job, error as Error);
            throw error;
        }
    }

    @Process({
        name: JobNames.CALL_REPORT_ANALYZE,
        concurrency: resolveConcurrency('CALL_REPORT_ANALYZE_CONCURRENCY', 2),
    })
    @CallSource(
        `queue:${JobNames.CALL_REPORT_ANALYZE}`,
        'Очередь: разбор звонка',
    )
    async handleAnalyze(
        job: Job<CallReportAnalyzeStagePayload | CallReportJobPayload>,
    ): Promise<void> {
        annotateCallContext(() => callReportJobCallContext(job.data));
        const { domain, activityId } = job.data;
        this.logger.log(
            `ANALYZE: ${domain}, activity ${activityId} (job ${job.id})`,
        );
        try {
            // Легаси-джоб без transcriptionId (поставлен до разбивки на
            // стадии) — прогоняем весь конвейер целиком.
            const result =
                'transcriptionId' in job.data && job.data.transcriptionId
                    ? await this.pipeline.executeAnalyze(job.data)
                    : await this.pipeline.execute(job.data);
            this.logger.log(
                `Звонок обработан: transcription ${result.transcriptionId}, ` +
                    `provider ${result.provider}, callType=${result.callType ?? '—'}, ` +
                    `resume=${result.resumeSaved}, recomendation=${result.recomendationSaved}`,
            );
            // Запись — ранняя в разговоре из нескольких записей: отдельно не
            // разбирается (смарт, глубокий разбор, проверка регламента), её
            // разбор делается у главной записи.
            if (result.conversationRecord) {
                this.logger.log(
                    `Запись ${result.transcriptionId} — часть разговора, разбор у записи ${result.conversationRecord.mainTranscriptionId}`,
                );
                return;
            }
            // Гейт нерелевантности: чужой/посторонний разговор — смарт и
            // глубокий разбор не делаем (классификация уже в ais).
            if (result.irrelevant) {
                this.logger.log(
                    `Звонок ${result.transcriptionId} нерелевантен — смарт-элемент и глубокий разбор пропущены`,
                );
                return;
            }
            // Гейт порога ТИПА (решение А.1): звонок короче порога своего
            // типа остановлен конвейером после классификации — дорогой
            // глубокий разбор (три вызова модели и синтез) и смарт-элемент
            // для него не делаем, иначе пилот порога на портале ничего не
            // экономил бы.
            if (result.shortCall) {
                this.logger.log(
                    `Звонок ${result.transcriptionId} короче порога своего типа (${result.callType ?? '—'}) — смарт-элемент и глубокий разбор пропущены`,
                );
                return;
            }
            if (job.data.createSmartItem && hasCardOf(job.data)) {
                await this.createSmartItem(
                    result.transcriptionId,
                    result.callType,
                    job.data,
                );
            }
            // Глубокий разбор идёт ПОСЛЕ базового элемента: каркас со
            // связями и транскриптом уже стоит, разбор дополняет его по
            // xmlId. Если разбор не удался — остаётся базовый элемент.
            // Разбор может УТОЧНИТЬ тип (синтез видел весь разговор) —
            // дальше идёт итоговый тип.
            const callType = await this.runDeepAnalysis(
                result.transcriptionId,
                result.callType,
                job.data,
                result.classifyConfidence ?? null,
                result.conversation ?? null,
            );
            // Проверка по документам компании — ПОСЛЕ разбора: ей нужны
            // установленные факты звонка (продукты, возражения, хвост/5К).
            await this.runComplianceReview(
                result.transcriptionId,
                callType,
                job.data,
            );
        } catch (error) {
            this.reportFailure('ANALYZE', job, error as Error);
            throw error;
        }
    }

    /**
     * Глубокий разбор (7 разделов, спич, оценки) и его запись. Считается
     * здесь же — внешнего агента-аналитика больше нет; приём результата
     * переиспользует AgentAnalysisIntakeService (идемпотентность, ais,
     * дополнение смарт-элемента, таймлайн разделов).
     *
     * Ошибка НЕ роняет джоб: транскрипт, первичный анализ и базовый
     * элемент уже сохранены, разбор дольётся повторным прогоном.
     *
     * Тип задания — `givenCallType` по правилам разбора портала («один
     * холодный звонок»: call — это cold).
     */
    private async runDeepAnalysis(
        transcriptionId: string,
        givenCallType: string | null,
        payload: CallReportJobPayload,
        classifyConfidence: number | null = null,
        conversation: ConversationResolution | null = null,
    ): Promise<string | null> {
        let callType = givenCallType;
        try {
            // Включение и модель шага — из настроек портала (склейка
            // портал → env CALL_REPORT_DEEP_ANALYSIS_ENABLED → дефолт).
            const settings = await this.settingsService.resolve(payload.domain);
            callType = coldSingleCallTypeOf(
                givenCallType,
                settings.analysisRules,
            );
            if (!settings.deepAnalysisEnabled) {
                this.logger.log(
                    `Глубокий разбор выключен для ${payload.domain} (настройки/env) — пропуск`,
                );
                return callType;
            }
            const row =
                await this.transcriptionStore.findPipelineById(transcriptionId);
            if (!row.text) {
                this.logger.warn(
                    `Транскрипт ${transcriptionId} пуст — глубокий разбор пропущен`,
                );
                return callType;
            }
            // Слой 0: «паспорт звонка» (CRM-контекст, направление, история) —
            // fail-open, пустой паспорт не мешает разбору.
            // Главная запись разговора: ранние записи своего разговора в
            // истории прошлых звонков паспорта не нужны (их пометку ставит
            // запись разбора, а паспорт собран раньше).
            const passport = passportWithoutConversationRecords(
                await this.contextBuilder.build(row),
                conversation?.source.conversation,
            );
            this.logger.log(
                `Паспорт звонка ${transcriptionId}: certainty=${passport.certainty}, ` +
                    `история=${passport.history.length}, identity=${passport.identity.length}`,
            );
            const passportBlock = this.contextBuilder.renderForPrompt(passport);
            // Расшифровка с таймкодами (П6): модель ссылается на метки
            // [mm:ss] в startSec/endSec цитат; без сегментов — текст.
            // Главная запись разговора из нескольких записей — склеенная
            // расшифровка всего разговора. Подписи говорящих (настройка
            // портала) ставятся здесь — после гейтов, до первого прохода.
            const input = await deepAnalysisInputOf(
                this.speakerLabels,
                this.transcriptionStore,
                this.logger,
                {
                    row,
                    conversation,
                    domain: payload.domain,
                    settings,
                },
            );
            const transcript = input.transcript;
            // Режим разбора: focus — четыре фокус-вызова + синтез (Фаза 2
            // плана v2, глубже и точнее); иначе — цельный разбор.
            const model = settings.deepAnalysisModel ?? undefined;
            // Штатный режим — многослойный фокус-разбор (Фаза 2 плана v2:
            // глубже и точнее). Цельный CallDeepAnalysisService — страховка:
            // если фокус-разбор не собрался (выжило <2 проходов), звонок
            // всё равно получает разбор одним вызовом. Но если проходы
            // оборвались на поставщике модели (таймаут, 429, 5xx, отказали
            // все поставщики), страховку не зовём: самый тяжёлый запрос
            // почти наверняка оборвётся так же и добавит сбой в
            // предохранитель — звонок сразу уходит в догон (11.11.2026).
            // Реплики, из которых собран текст для модели (после разметки
            // говорящих или снятия подписей), — по ним проверяются вердикты
            // методики (verify); нет реплик — опции прежние.
            const segments = input.conversation
                ? input.conversation.source.segments
                : (input.evidence?.segments ?? row.segments);
            const focus = await this.focusAnalysis.runWithOutcome(
                payload.domain,
                transcript,
                callType,
                passportBlock,
                {
                    model,
                    ...(segments && segments.length > 0 ? { segments } : {}),
                },
            );
            const analysis =
                focus.analysis ??
                (focus.providerFailure
                    ? null
                    : await this.deepAnalysis.run(
                          payload.domain,
                          transcript,
                          callType,
                          passportBlock,
                          { model },
                      ));
            if (!analysis) {
                // Звонок без разбора: фокус оборвался на поставщике или
                // модель не ответила и на страховку — отметка, догон поставит
                // анализ заново, когда поставщик ответит (требование
                // владельца 10.11.2026).
                await this.repairStore?.markFailed({
                    ...payload,
                    transcriptionId,
                });
                return callType;
            }
            // Фокус не собрался — записан цельный разбор-страховка; догон
            // переделает его многослойным, когда поставщик снова ответит.
            if (!focus.analysis)
                analysis.incompleteParts = [...CALL_ANALYSIS_FOCUS_PARTS];

            // Версия аналитика в поле смарта «Версия скилла агента»: раньше
            // заполнялась только внешним агентом и у внутреннего пути была
            // вечно пустой.
            analysis.agentVersion ??= 'internal-focus-v2';
            // Расход разметки говорящих одиночной записи — в расход разбора
            // (у разговора он идёт вместе с проверками «это продолжение?»).
            if (input.completions.length > 0) {
                analysis.usage = addCompletionsUsage(
                    analysis.usage,
                    input.completions,
                );
            }
            // Версии разбора (план AI-аналитики §5.4): ряд оценок сравним
            // только внутри одной версии промпта/рубрики/реестра/атрибуции/
            // классификатора — без них витрина не построит тренды. Метки
            // методики и правил разбора портала — из самого разбора.
            analysis.versions ??= buildAnalysisVersions(
                await this.resolveRegistryHash(payload.domain),
                methodologyTagOf(analysis),
                rulesTagOf(analysis),
            );
            const finalCallType = this.refineCallType(
                analysis,
                callType,
                classifyConfidence,
                transcriptionId,
            );
            // Правило разбора портала — к разбору целиком или никак: тип
            // уточнён синтезом мимо блока правила — не применяется, строка
            // в журнал (страховка при приёме смотрит на ту же метку и тип).
            for (const note of analysisRulesTypeShiftNotes({
                rules: settings.analysisRules,
                rulesTag: analysis.rulesTag,
                taskCallType: callType,
                finalCallType,
            })) {
                this.logger.log(
                    `Правила разбора (transcription ${transcriptionId}): ${note}`,
                );
            }
            // Записи отчётности менеджера (ОП KPI / ОП История) — кодом по
            // CRM-ссылкам клиента и дате; раньше эти поля заполнял только
            // внешний агент и пустовали всегда.
            await this.attachListLinks(
                analysis,
                payload.domain,
                passport,
                row,
                finalCallType,
            );

            // Разговор из нескольких записей пишется у главной записи; правила
            // «без карточки» и «после повторного распознавания» — те же.
            const written =
                input.conversation && this.conversationAnalysis
                    ? await this.conversationAnalysis.writeMain(
                          transcriptionId,
                          CallReportProcessor.ANALYZER_NAME,
                          analysis,
                          input.conversation,
                          ...this.conversationIntakeArgs(payload),
                      )
                    : await this.intakeAnalysis(
                          transcriptionId,
                          analysis,
                          payload,
                          input.evidence,
                      );
            this.logger.log(
                `Глубокий разбор записан: ais ${written.aiId}, ` +
                    `смарт-элемент ${written.smartItemId ?? '—'}`,
            );
            // Алерт РОПу в день звонка (риск-флаг / срочный коучинг) —
            // после успешной записи разбора; fail-open внутри сервиса. Разбор
            // — после страховок правил портала, как его записал приём (тип
            // уже окончательный); портал без правил — тот же объект.
            if (!payload.skipAlerts) {
                await this.alerts.notifyIfNeeded(
                    payload.domain,
                    analysisWithRules(analysis),
                    row,
                    written.smartItemId ?? null,
                );
            }
            return finalCallType;
        } catch (error) {
            this.logger.warn(
                `Глубокий разбор не записан (${payload.domain}, activity ` +
                    `${payload.activityId}): ${(error as Error).message}`,
            );
            return callType;
        }
    }

    /**
     * Запись разбора. После повторного распознавания старый разбор замещён
     * (superseded): он не держит идемпотентность приёма, новый пишется рядом
     * (в карточку Битрикса — по тому же ключу дела). Звонок без сделки и лида
     * и догон прошлого — только в базу, без карточки и таймлайна. `evidence`
     * — сегменты, которые видела модель (разметка говорящих): по ним сверка
     * цитат и метка разметки, строка не перечитывается. Обычный путь — без
     * дополнительных параметров приёма.
     */
    private intakeAnalysis(
        transcriptionId: string,
        analysis: AgentCallAnalysisDto,
        payload: CallReportJobPayload,
        evidence: AnalysisEvidenceSource | null,
    ) {
        const options = this.intakeOptionsOf(payload);
        return Object.keys(options).length || evidence
            ? this.analysisIntake.intake(
                  transcriptionId,
                  CallReportProcessor.ANALYZER_NAME,
                  analysis,
                  null,
                  evidence,
                  options,
              )
            : this.analysisIntake.intake(
                  transcriptionId,
                  CallReportProcessor.ANALYZER_NAME,
                  analysis,
              );
    }

    /** Параметры приёма для разговора: обычный звонок — без лишнего аргумента. */
    private conversationIntakeArgs(
        payload: CallReportJobPayload,
    ): [AgentAnalysisIntakeOptions] | [] {
        const options = this.intakeOptionsOf(payload);
        return Object.keys(options).length ? [options] : [];
    }

    /** Параметры приёма разбора по заданию: без карточки, поверх замещённых. */
    private intakeOptionsOf(
        payload: CallReportJobPayload,
    ): AgentAnalysisIntakeOptions {
        return {
            ...(payload.retranscribe ? { ignoreSuperseded: true } : {}),
            ...(hasCardOf(payload) ? {} : { skipCard: true }),
        };
    }

    /** Хэш реестра типов домена — часть версий разбора; недоступен → builtin. */
    private async resolveRegistryHash(domain: string): Promise<string> {
        try {
            const registry = await this.callTypeRegistry.resolve(domain);
            return buildRegistryHash(registry.codes);
        } catch (error) {
            this.logger.warn(
                `Реестр типов недоступен (${domain}): ${(error as Error).message} — ` +
                    `versions.registry=${CALL_REPORT_REGISTRY_BUILTIN}`,
            );
            return CALL_REPORT_REGISTRY_BUILTIN;
        }
    }

    /**
     * Привязка к записям отчётности: только если модель их не установила
     * (внутренний разбор кандидатов не видит). Fail-open.
     */
    private async attachListLinks(
        analysis: AgentCallAnalysisDto,
        domain: string,
        passport: CallPassport,
        row: TranscriptionPipelineView,
        callType: string | null,
    ): Promise<void> {
        if (analysis.kpiItem || analysis.historyItem) return;
        try {
            const links = await this.listLinker.find(
                domain,
                passport,
                row,
                callType,
            );
            if (links.kpiItem) analysis.kpiItem = links.kpiItem;
            if (links.historyItem) analysis.historyItem = links.historyItem;
            if (
                links.relatedReportIds.length &&
                !analysis.relatedReportIds?.length
            ) {
                analysis.relatedReportIds = links.relatedReportIds;
            }
        } catch (error) {
            this.logger.warn(
                `Привязка записей отчётности не удалась (${domain}, transcription ${row.id}): ${(error as Error).message}`,
            );
        }
    }

    /**
     * Синтез разбора видел ВЕСЬ разговор, паспорт и материалы, классификатор —
     * выжимку, и вернул callTypeRefined. Перекрываем тип, когда классификатор
     * молчал, ответил «другое» или был не уверен; уверенный ответ
     * классификатора остаётся, расхождение только логируется (калибровка
     * по ais: обе версии сохраняются в agent-analysis).
     */
    private refineCallType(
        analysis: AgentCallAnalysisDto,
        callType: string | null,
        classifyConfidence: number | null,
        transcriptionId: string,
    ): string | null {
        const refined = analysis.callTypeRefined ?? null;
        if (!refined || refined === callType) return callType;
        const classifierWeak =
            callType === null ||
            callType === 'other' ||
            (classifyConfidence ?? 1) < CLASSIFY_ESCALATION_CONFIDENCE;
        if (!classifierWeak) {
            this.logger.log(
                `Синтез не согласен с классификатором (transcription ${transcriptionId}): ` +
                    `${callType} vs ${refined} — оставлен уверенный ответ классификатора`,
            );
            return callType;
        }
        this.logger.log(
            `Тип звонка уточнён синтезом (transcription ${transcriptionId}): ` +
                `${callType ?? '—'} (confidence ${classifyConfidence ?? '—'}) → ${refined}` +
                (analysis.callTypeReason ? `: ${analysis.callTypeReason}` : ''),
        );
        analysis.callType = refined;
        return refined;
    }

    /**
     * Проверка звонка по документам компании (скрипт, регламент, факты
     * о продукте, методология презентации) — Фаза 3 плана
     * ai/tasks/rag-driven-analysis-plan.md.
     *
     * Отдельный дешёвый вызов, выключен по умолчанию. Ошибка не роняет
     * джоб: разбор звонка уже записан.
     */
    private async runComplianceReview(
        transcriptionId: string,
        callType: string | null,
        payload: CallReportJobPayload,
    ): Promise<void> {
        try {
            const settings = await this.settingsService.resolve(payload.domain);
            if (!settings.complianceReviewEnabled) return;
            const row =
                await this.transcriptionStore.findPipelineById(transcriptionId);
            await this.complianceReview.run(
                row,
                callType,
                settings.deepAnalysisModel ?? undefined,
                // Наши собственные названия: без них проверка по регламенту
                // принимает партнёрское имя за чужой бренд (прод 08.09.2026).
                settings.ownOrgNames,
            );
        } catch (error) {
            this.logger.warn(
                `Проверка по регламенту не выполнена (${payload.domain}, ` +
                    `activity ${payload.activityId}): ${(error as Error).message}`,
            );
        }
    }

    /**
     * Базовый элемент смарта после анализа. Ошибка НЕ роняет джоб:
     * транскрипт и ais-записи уже сохранены, повторный прогон стоил бы
     * бюджета транскрибации. Элемент дольётся ретраем скана или глубоким
     * анализом — writer работает upsert-ом по xmlId.
     */
    private async createSmartItem(
        transcriptionId: string,
        callType: string | null,
        payload: CallReportJobPayload,
    ): Promise<void> {
        try {
            const itemId = await this.baseItem.createBaseItem(
                transcriptionId,
                callType,
            );
            this.logger.log(
                itemId
                    ? `Смарт-элемент ${itemId} (transcription ${transcriptionId})`
                    : `Смарт не установлен на ${payload.domain} — элемент не создан`,
            );
        } catch (error) {
            this.logger.warn(
                `Смарт-элемент не создан (${payload.domain}, activity ` +
                    `${payload.activityId}): ${(error as Error).message}`,
            );
        }
    }

    /** Постановка стадии анализа вслед за транскрибацией. */
    private async dispatchAnalyze(
        payload: CallReportJobPayload,
        transcriptionId: string,
    ): Promise<void> {
        const stagePayload: CallReportAnalyzeStagePayload = {
            ...payload,
            transcriptionId,
        };
        const jobId = `${buildDedupKey(payload.domain, payload.activityId)}:analyze`;
        await this.queueDispatcher.dispatch(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_ANALYZE,
            stagePayload,
            jobId,
            analyzeJobOptions(),
        );
        this.logger.log(
            `Стадия ANALYZE поставлена в очередь (${jobId}, transcription ${transcriptionId})`,
        );
    }

    /** Лог провала стадии; Telegram — только на последней попытке. */
    private reportFailure(
        stage: string,
        job: Job<CallReportJobPayload>,
        error: Error,
    ): void {
        const { domain, activityId } = job.data;
        const maxAttempts = job.opts.attempts ?? 1;
        const isLastAttempt = job.attemptsMade + 1 >= maxAttempts;
        this.logger.error(
            `Ошибка стадии ${stage} ${domain}/${activityId}` +
                `${isLastAttempt ? ` (все ${maxAttempts} попытки исчерпаны)` : ''}: ${error.message}`,
            {
                ...(isLastAttempt ? { telegram: true } : {}),
                domain,
                activityId,
                stage,
            },
        );
    }
}
