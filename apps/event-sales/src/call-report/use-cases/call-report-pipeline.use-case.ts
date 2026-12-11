import { renderTranscriptWithTimecodes } from '@lib/call-lib/transcription/types/transcript-segment.types';
import {
    Injectable,
    Logger,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from 'generated/prisma';
import { PBXService } from '@lib/pbx/pbx.service';
import {
    buildDedupKey,
    CALL_RECOMENDATION_TYPE,
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    CALL_RESUME_TYPE,
    isCardEntityType,
    CallAnalysisBitrixService,
    CallReportEntityType,
    isTranscribedRow,
    TranscriptionPipelineView,
    TranscriptionRouterService,
    TranscriptionStoreService,
    transcriptionProviderRecordOf,
    AiService,
    PortalStubGuard,
    YandexCallBusyError,
} from '@lib/call-lib';
import { LlmOrchestratorService, LlmModel, LLM_MODELS } from '@lib/ai-rag';
import { AI_FIRST_PASS_DISABLED } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.types';
import { renderPresentationStrictnessBlock } from '../contracts/call-deep-analysis.contract';
import { isClientStoryEnabled } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { renderAnalysisRulesClassifyBlock } from '../analysis-rules/analysis-rules.util';
import { renderClientStoryClassifyFacts } from '../services/client-story/client-story-render.util';
import { CallClassifyStepService } from '../services/call-classify-step.service';
import {
    CallContextBuilderService,
    CallPassport,
} from '../services/call-context-builder.service';
import {
    callDurationSecOf,
    resolveAnalysisStop,
} from '../services/call-duration-gate.util';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import { ConversationAnalysisService } from '../conversation/conversation-analysis.service';
import { conversationRecordResult } from '../conversation/conversation-result.util';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import { withoutSpeakerLabels } from '../speaker-labels/speaker-labels-row.util';
import { aiEntityOf, entityColumnsOf, hasCardOf } from './call-entity.util';
import { settleRetranscribedAnalysis } from './call-retranscribe-text-only.util';

/** Итог контура 1: тексты (null — не посчитано) и модель, которой считали. */
interface LlmAnalysisOutcome {
    resume: string | null;
    recomendation: string | null;
    model: LlmModel;
}

/** Запасная модель контура 1 из env CALL_REPORT_LLM_FALLBACK_MODEL: только известный код, иначе null. */
export function resolveFallbackLlmModel(
    raw: string | undefined,
): LlmModel | null {
    const value = raw?.trim();
    return value && LLM_MODELS.includes(value as LlmModel)
        ? (value as LlmModel)
        : null;
}

/** Задача конвейера: один звонок (по сделке или лиду) на обработку. */
export interface CallReportJobPayload {
    domain: string;
    activityId: number;
    /**
     * Id сущности-владельца звонка. Историческое имя: для entityType='lead'
     * здесь лежит id ЛИДА, для 'company' и 'contact' — компании и контакта,
     * для 'none' — 0 (менять имя нельзя — payload живёт в Redis-джобах).
     */
    dealId: number;
    /** Тип владельца; отсутствует в старых джобах → 'deal'. */
    entityType?: CallReportEntityType;
    callId?: string;
    callStartedAtIso?: string;
    durationSec?: number;
    /**
     * Bitrix-id сотрудника, КОТОРЫЙ ЗВОНИЛ (PORTAL_USER_ID телефонии).
     * Именно он попадает в строку транскрибации и в отчёты: разбор речи
     * должен числиться за тем, кто говорил, а не за владельцем сделки
     * (прод-инцидент 24.08.2026 — в списке анализа отображались чужие
     * менеджеры). Нет значения (ручной путь) — берём ответственного.
     */
    callerUserId?: number;
    /**
     * После стадии ANALYZE создать базовый элемент смарта «AI-анализ
     * звонков». Ставит флаг сканер (cron/ручка), исполняет процессор —
     * сам конвейер смарт по-прежнему не трогает. Отсутствует в старых
     * джобах → false.
     */
    createSmartItem?: boolean;
    /**
     * Смоук (B12, решение 22.09.2026): не останавливать звонок порогом
     * длительности своего типа после классификации — звонок короче порога
     * идёт полным путём. Гейт нерелевантности при этом остаётся. Ставит
     * только ручной скан; отсутствует в старых джобах и у крона → false.
     */
    ignoreDurationGate?: boolean;
    /**
     * Не создавать карточку «AI-анализ звонков» и записи в таймлайне сделки:
     * разбор пишется только в базу. Ставит сканер звонку без сделки и лида
     * (контакт, компания, смарт-процесс без сделки), догон прошлого из
     * админки, а обход, вечерний догон и повторное распознавание — любому
     * звонку, когда карточки выключены в настройках портала. Нет флага —
     * как всегда.
     */
    skipCard?: boolean;
    /** Не слать РОПу алерт по риску в разборе (догон прошлых звонков). */
    skipAlerts?: boolean;
    /**
     * Повторное распознавание из админки: запись скачивается и
     * распознаётся заново, даже если строка уже `done` с текстом; после
     * удачи классификация и разбор по прежнему тексту получают
     * `superseded`, дальше — обычный конвейер. Не удалось — строка и её
     * записи не меняются. Ставит только воркер повторного распознавания.
     */
    retranscribe?: boolean;
    /**
     * Повторное распознавание «только расшифровка» (вместе с retranscribe):
     * после удачи классификация и разбор остаются действующими, на разбор
     * ставится метка «расшифровка заменена», ANALYZE не ставится. Разбор
     * обновляет переразбор по списку. Нет — как обычно.
     */
    textOnly?: boolean;
}

/**
 * Задача стадии анализа: та же адресация звонка + id строки транскрипции,
 * созданной стадией транскрибации (текст НЕ кладём в Redis-payload —
 * стадия анализа перечитывает его из БД).
 */
export interface CallReportAnalyzeStagePayload extends CallReportJobPayload {
    transcriptionId: string;
    /**
     * Подтверждённый состав разговора из нескольких записей: номера записей по
     * порядку, последняя — главная. Кладёт ранняя запись, когда ставит разбор
     * главной: так главная собирается по известному составу без повторной
     * проверки моделью. Отсутствует у одиночных записей и старых джобов.
     */
    conversationRecordIds?: string[];
}

/** Результат стадии транскрибации. */
export interface CallReportTranscribeResult {
    transcriptionId: string;
    provider: string;
}

export interface CallReportPipelineResult {
    transcriptionId: string;
    provider: string;
    resumeSaved: boolean;
    recomendationSaved: boolean;
    /** Тип звонка от дешёвого классификатора (null — классификация не удалась/выключена). */
    callType: string | null;
    /** Уверенность классификатора 0..1 (null — классификации не было). */
    classifyConfidence?: number | null;
    /**
     * Гейт нерелевантности сработал: разговор не про работу менеджера
     * (звонок в стороннюю организацию и т.п.) — анализ остановлен после
     * классификации, процессор не создаёт смарт и не делает глубокий разбор.
     */
    irrelevant?: boolean;
    /** Порог ТИПА (А.1) сработал: звонок короче порога своего типа — остановлен после классификации, как irrelevant. */
    shortCall?: boolean;
    /** Запись ранняя в разговоре из нескольких записей: остановлена до классификации, разбор у главной записи. */
    conversationRecord?: { mainTranscriptionId: string };
    /** Запись главная в разговоре из нескольких записей: процессору — склеенная расшифровка и состав разговора. */
    conversation?: ConversationResolution;
}

const APP_NAME = 'call-report';

/**
 * Конвейер обработки одного звонка, ДВЕ стадии:
 *
 * 1. executeTranscribe — аудио из Bitrix → транскрибация (Yandex/Vibecode
 *    по длительности) → персист текста + менеджера;
 * 2. executeAnalyze — дешёвая классификация типа (VibeCode, ключ портала)
 *    → первичный RAG-анализ (resume + recomendation ОДНИМ объединённым
 *    вызовом LLM) → ais-записи → резюме в таймлайн сделки.
 *
 * В очереди стадии идут отдельными джобами (CALL_REPORT_TRANSCRIBE →
 * CALL_REPORT_ANALYZE): транскрибация звонка N+1 не ждёт анализа звонка N.
 * execute() гоняет обе стадии подряд — синхронный путь /analyze.
 *
 * Смарт-элемент здесь НЕ создаётся — его создаёт push-back внешнего
 * агента (agent-gate) поверх этих данных.
 *
 * Идемпотентность: upsert по dedup_key; при ошибке транскрибации строка
 * получает status='error' и звонок снова виден дедупу следующего скана.
 * Ошибки анализа НЕ ломают строку (транскрипт уже сохранён) — LLM-шаги
 * мягкие, ретрай стадии анализа делает Bull.
 */
@Injectable()
export class CallReportPipelineUseCase {
    private readonly logger = new Logger(CallReportPipelineUseCase.name);
    /**
     * Запасная модель контура 1 (env CALL_REPORT_LLM_FALLBACK_MODEL): упала
     * основная (GigaChat) — один повтор ею; null — повтора нет (план
     * устойчивости к провайдерам 28.10.2026).
     */
    private readonly fallbackLlmModel: LlmModel | null;

    constructor(
        private readonly pbxService: PBXService,
        private readonly transcriptionRouter: TranscriptionRouterService,
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly aiService: AiService,
        private readonly llmOrchestrator: LlmOrchestratorService,
        private readonly classifyStep: CallClassifyStepService,
        private readonly contextBuilder: CallContextBuilderService,
        private readonly settingsService: CallReportSettingsService,
        configService: ConfigService,
        @Optional()
        private readonly conversationAnalysis?: ConversationAnalysisService,
        @Optional() private readonly stubGuard?: PortalStubGuard,
    ) {
        this.fallbackLlmModel = resolveFallbackLlmModel(
            configService.get<string>('CALL_REPORT_LLM_FALLBACK_MODEL'),
        );
    }

    /** Обе стадии подряд (синхронный путь POST /call-report/analyze). */
    async execute(
        payload: CallReportJobPayload,
    ): Promise<CallReportPipelineResult> {
        const transcribed = await this.executeTranscribe(payload);
        return this.executeAnalyze({
            ...payload,
            transcriptionId: transcribed.transcriptionId,
        });
    }

    /**
     * Стадия 1 — транскрибация: upsert строки → аудио из Bitrix →
     * Yandex/Vibecode → персист текста и менеджера. Ошибка → строка в
     * status='error' (звонок снова виден дедупу) и проброс в Bull.
     * Звонок уже распознан (done с текстом) — сохранённый текст, без
     * повторного распознавания: ретрай задания и ручной /analyze больше не
     * платят Яндексу второй раз (19.11.2026).
     */
    async executeTranscribe(
        payload: CallReportJobPayload,
    ): Promise<CallReportTranscribeResult> {
        const dedupKey = buildDedupKey(payload.domain, payload.activityId);
        const existing =
            await this.transcriptionStore.findPipelineByDedupKey(dedupKey);
        if (!payload.retranscribe && isTranscribedRow(existing)) {
            this.logger.log(
                `Стадия TRANSCRIBE: ${payload.domain}, activity ${payload.activityId} уже распознан ` +
                    `(строка ${existing.id}, ${existing.provider ?? '—'}) — беру сохранённый текст`,
            );
            return {
                transcriptionId: existing.id,
                provider: existing.provider ?? 'unknown',
            };
        }
        // Повторное распознавание строку не трогает, пока не удалось: статус
        // и текст остаются прежними.
        const row =
            payload.retranscribe && existing
                ? existing
                : await this.transcriptionStore.startPipeline({
                      dedupKey,
                      domain: payload.domain,
                      activityId: String(payload.activityId),
                      callId: payload.callId,
                      callStartedAt: payload.callStartedAtIso
                          ? new Date(payload.callStartedAtIso)
                          : undefined,
                      ...entityColumnsOf(payload),
                      durationSec: payload.durationSec,
                      app: APP_NAME,
                  });

        try {
            this.logger.log(
                `Стадия TRANSCRIBE: ${payload.domain}, activity ${payload.activityId} (строка ${row.id})`,
            );
            const { bitrix } = await this.pbxService.init(payload.domain);
            const bx = new CallAnalysisBitrixService(bitrix);

            const activity = await bx.getActivityById(payload.activityId);
            if (!activity) {
                throw new NotFoundException(
                    `Activity ${payload.activityId} not found (${payload.domain})`,
                );
            }
            const audioFiles = await bx.getAudioFiles([activity]);
            if (!audioFiles.length) {
                throw new NotFoundException(
                    `No audio files in activity ${payload.activityId}`,
                );
            }
            const audioFile = audioFiles[0];
            const buffer = await bx.downloadAudioBuffer(audioFile.downloadUrl);

            const transcribed = await this.transcriptionRouter.transcribe({
                buffer,
                fileName: audioFile.fileName,
                domain: payload.domain,
                durationSec: payload.durationSec,
                // Страж Яндекса: замок, лимит и номер операции — по звонку.
                callKey: dedupKey,
                ...(payload.retranscribe ? { fresh: true } : {}),
            });
            const { text, segments } = transcribed;
            // В базу — с облаком Whisper (local-whisper:cloudru): расход
            // отличает платный Cloud.ru от бесплатных.
            const provider = transcriptionProviderRecordOf(transcribed);
            // Заглушка портала вместо записи — сбой распознавания, а не текст.
            await this.stubGuard?.assertNotStub(text, {
                key: dedupKey,
                domain: payload.domain,
                label: `из дела ${payload.activityId}`,
            });

            // Менеджер звонка — ТОТ, КТО ЗВОНИЛ (из телефонии). Ответственный
            // сделки берётся только как запасной вариант: звонок Софьи по
            // сделке Анны должен числиться за Софьей, иначе фильтр по
            // сотрудникам и отчёты показывают разных людей.
            const responsibleId =
                payload.callerUserId ??
                (await this.getResponsibleId(bitrix, bx, payload).catch(
                    (error: Error) => {
                        this.logger.warn(
                            `Ответственный ${payload.entityType ?? 'deal'} ${payload.dealId} не получен: ${error.message}`,
                        );
                        return undefined;
                    },
                ));

            await this.transcriptionStore.finishPipeline(row.id, {
                status: 'done',
                provider,
                text,
                segments,
                symbolsCount: String(text.length),
                durationSec: payload.durationSec,
                userId:
                    responsibleId !== undefined
                        ? String(responsibleId)
                        : undefined,
            });
            if (payload.retranscribe) {
                await settleRetranscribedAnalysis(this.aiService, row.id, {
                    textOnly: payload.textOnly === true,
                    now: new Date(),
                    logger: this.logger,
                });
            }
            this.logger.log(
                `Стадия TRANSCRIBE готова: строка ${row.id}, ${provider}, ${text.length} симв.`,
            );
            return { transcriptionId: row.id, provider };
        } catch (error) {
            // Звонок распознаёт другой запуск (замок стража Яндекса) —
            // строка его, ошибкой её не помечаем.
            if (
                !(error instanceof YandexCallBusyError) &&
                !payload.retranscribe
            ) {
                await this.transcriptionStore
                    .finishPipeline(row.id, { status: 'error' })
                    .catch(() => undefined);
            }
            throw error;
        }
    }

    /**
     * Стадия 2 — анализ: классификация типа → объединённый LLM-анализ →
     * ais-записи → таймлайн. Текст перечитывается из БД по transcriptionId.
     * LLM-шаги мягкие (не роняют стадию); infra-ошибки пробрасываются в
     * Bull для ретрая — транскрипт при этом уже сохранён и не теряется.
     */
    async executeAnalyze(
        payload: CallReportAnalyzeStagePayload,
    ): Promise<CallReportPipelineResult> {
        this.logger.log(
            `Стадия ANALYZE: ${payload.domain}, activity ${payload.activityId} (строка ${payload.transcriptionId})`,
        );
        // Стадия идёт без подписей говорящих, даже если они сохранены:
        // классификация, гейты и контур резюме видят то же, что и до
        // разметки. Разметка — у глубокого разбора, после гейтов.
        const row = withoutSpeakerLabels(
            await this.transcriptionStore.findPipelineById(
                payload.transcriptionId,
            ),
        );
        const text = row.text ?? '';
        if (!text) {
            throw new NotFoundException(
                `Транскрипция ${payload.transcriptionId} без текста — стадия анализа невозможна`,
            );
        }
        const provider = row.provider ?? 'unknown';
        // Склейка записей (режим выключен — route даёт single): ранняя
        // запись отдельно не разбирается, главная идёт по склеенному тексту.
        const route = await this.conversationAnalysis?.route(payload, row);
        if (route?.kind === 'early') {
            return conversationRecordResult(
                payload.transcriptionId,
                provider,
                route.mainTranscriptionId,
            );
        }
        const resolution = route?.kind === 'main' ? route.resolution : null;
        const stitched = resolution?.source.transcript;
        // Расшифровка с таймкодами для LLM (П6); без сегментов — текст.
        const transcript =
            stitched ??
            (renderTranscriptWithTimecodes(row.segments ?? []) || text);

        // Настройки портала (склейка портал → env → дефолт): классификация
        // и модель первичного анализа управляются из админки без деплоя.
        const settings = await this.settingsService.resolve(payload.domain);

        // Паспорт звонка (слой 0) — ДО классификации: CRM-факты (лид создан
        // заявкой с сайта, звонок по сделке) — подсказка классификатору
        // типа; тот же паспорт затем префиксуется первичному LLM-анализу.
        const passport = await this.buildPassport(row);

        // Дописки к инструкции классификатора: CRM-подсказка паспорта +
        // строгость определения презентации (настройка портала — тип
        // звонка и разбор следуют одной планке) + блоки классификатора
        // правил разбора портала (нет правил или блока — ничего).
        const classifyExtra =
            [
                passport
                    ? this.contextBuilder.renderClassifyHint(passport)
                    : null,
                renderPresentationStrictnessBlock(
                    settings.presentationStrictness,
                ) || null,
                renderAnalysisRulesClassifyBlock(settings.analysisRules) ||
                    null,
                // Факты контекста работы с клиентом — сразу за блоком
                // классификатора правила client_story (он ссылается на них
                // «ниже»); правило выключено — ничего.
                passport && isClientStoryEnabled(settings.analysisRules)
                    ? renderClientStoryClassifyFacts(passport) || null
                    : null,
            ]
                .filter(Boolean)
                .join('') || null;

        const classification = await this.classifyStep.run(
            stitched ?? text,
            payload,
            payload.transcriptionId,
            settings.classifyEnabled,
            classifyExtra,
            // Приор по CRM: подстраховка при «другое»/неуверенности.
            passport?.callTypePrior ?? null,
            // Правила разбора портала: слияние типов («один холодный звонок»).
            settings.analysisRules,
        );

        // ГЕЙТЫ ПОСЛЕ КЛАССИФИКАЦИИ (call-duration-gate.util): нерелевантный
        // разговор и звонок короче порога СВОЕГО типа (А.1; скан режет лишь
        // по минимуму карты) останавливают разбор штатно — дорогие шаги не
        // тратятся, классификация уже в ais. Смоук ручного скана (B12)
        // выключает только порог типа — флагом задачи.
        const stop = resolveAnalysisStop({
            classification,
            // Разговор из нескольких записей — длительность всего разговора.
            durationSec: resolution
                ? resolution.source.durationSec
                : callDurationSecOf(payload.durationSec, row.durationSec),
            settings,
            ignoreDurationGate: payload.ignoreDurationGate === true,
        });
        if (stop) {
            this.logger.log(
                `${stop.message} (activity ${payload.activityId}) — анализ остановлен`,
            );
            return {
                transcriptionId: payload.transcriptionId,
                provider,
                resumeSaved: false,
                recomendationSaved: false,
                callType: classification?.callType ?? null,
                classifyConfidence: classification?.confidence ?? null,
                ...stop.result,
            };
        }

        // Контур резюме (GigaChat и др.) по умолчанию выключен — глубокий
        // разбор заполняет те же поля лучше (решение владельца 01.11.2026);
        // включается на портале выбором модели.
        const llmModel = this.resolveLlmModel(settings.llmModel);
        if (llmModel === null) {
            this.logger.log(
                `Контур резюме выключен настройкой портала ${payload.domain} (activity ${payload.activityId}) — резюме и рекомендации не считаются`,
            );
            return {
                transcriptionId: payload.transcriptionId,
                provider,
                resumeSaved: false,
                recomendationSaved: false,
                callType: classification?.callType ?? null,
                classifyConfidence: classification?.confidence ?? null,
                ...(resolution ? { conversation: resolution } : {}),
            };
        }

        // Тот же CRM-контекст, что у глубокого разбора: без него GigaChat
        // судит «холодный/тёплый» вслепую.
        const passportBlock = passport
            ? this.contextBuilder.renderForPrompt(passport)
            : null;
        const {
            resume,
            recomendation,
            model: usedModel,
        } = await this.runLlmAnalysis(
            passportBlock ? `${passportBlock}\n\n${transcript}` : transcript,
            payload,
            llmModel,
        );

        // В записях — модель, которой реально посчитано (могла быть запасная).
        const resumeSaved = await this.saveAiRecord(
            CALL_RESUME_TYPE,
            resume,
            payload,
            payload.transcriptionId,
            usedModel,
        );
        const recomendationSaved = await this.saveAiRecord(
            CALL_RECOMENDATION_TYPE,
            recomendation,
            payload,
            payload.transcriptionId,
            usedModel,
        );

        if (resume && hasCardOf(payload)) {
            const { bitrix } = await this.pbxService.init(payload.domain);
            const bx = new CallAnalysisBitrixService(bitrix);
            await this.addResumeToTimeline(bx, payload, resume).catch(error =>
                this.logger.warn(
                    `Таймлайн не записан (${payload.domain}, deal ${payload.dealId}): ${(error as Error).message}`,
                ),
            );
        }

        return {
            transcriptionId: payload.transcriptionId,
            provider,
            resumeSaved,
            recomendationSaved,
            callType: classification?.callType ?? null,
            classifyConfidence: classification?.confidence ?? null,
            ...(resolution ? { conversation: resolution } : {}),
        };
    }

    /** Паспорт звонка; любая ошибка → классификация и анализ без паспорта. */
    private async buildPassport(
        row: TranscriptionPipelineView,
    ): Promise<CallPassport | null> {
        try {
            return await this.contextBuilder.build(row);
        } catch (error) {
            this.logger.warn(
                `Паспорт звонка не собран (строка ${row.id}): ${(error as Error).message}`,
            );
            return null;
        }
    }

    /**
     * Резюме + рекомендации ОДНИМ объединённым вызовом LLM (провайдер сам
     * откатывается на два вызова при непарсибельном ответе; отдельного
     * kill-switch больше нет). Упала основная модель — один повтор запасной
     * из env, если она задана и отличается. Ошибка анализа не роняет
     * конвейер — транскрипт уже сохранён; `model` в ответе — чем посчитано.
     */
    private async runLlmAnalysis(
        text: string,
        payload: CallReportJobPayload,
        model: LlmModel,
    ): Promise<LlmAnalysisOutcome> {
        try {
            const pair = await this.llmOrchestrator.analyzeCall(
                model,
                text,
                payload.domain,
            );
            return { ...pair, model };
        } catch (error) {
            const fallback = this.fallbackLlmModel;
            if (fallback === null || fallback === model) {
                this.logger.warn(
                    `LLM-анализ не выполнен (activity ${payload.activityId}): ${(error as Error).message}`,
                );
                return { resume: null, recomendation: null, model };
            }
            this.logger.warn(
                `LLM ${model} не ответила (activity ${payload.activityId}): ${(error as Error).message} — повтор через ${fallback}`,
            );
            try {
                const pair = await this.llmOrchestrator.analyzeCall(
                    fallback,
                    text,
                    payload.domain,
                );
                return { ...pair, model: fallback };
            } catch (second) {
                this.logger.warn(
                    `LLM-анализ не выполнен и запасной моделью ${fallback} (activity ${payload.activityId}): ${(second as Error).message}`,
                );
                return { resume: null, recomendation: null, model };
            }
        }
    }

    /**
     * Модель контура резюме из настроек портала: известная модель — она;
     * `none` (дефолт) и незнакомое значение — контур выключен (null).
     */
    private resolveLlmModel(override?: string): LlmModel | null {
        if (override && LLM_MODELS.includes(override as LlmModel)) {
            return override as LlmModel;
        }
        if (override && override !== AI_FIRST_PASS_DISABLED) {
            this.logger.warn(
                `Незнакомая модель контура резюме «${override}» — контур выключен`,
            );
        }
        return null;
    }

    private async saveAiRecord(
        type: typeof CALL_RESUME_TYPE | typeof CALL_RECOMENDATION_TYPE,
        result: string | null,
        payload: CallReportJobPayload,
        transcriptionId: string,
        llmModel: LlmModel,
    ): Promise<boolean> {
        if (!result) return false;
        try {
            await this.aiService.create({
                provider: llmModel,
                model: llmModel,
                type,
                status: 'done',
                result,
                user_result: { text: result } as Prisma.JsonValue,
                activity_id: String(payload.activityId),
                ...aiEntityOf(payload),
                domain: payload.domain,
                app: APP_NAME,
                transcription_id: transcriptionId,
            });
            return true;
        } catch (error) {
            this.logger.warn(
                `AI-запись ${type} не сохранена: ${(error as Error).message}`,
            );
            return false;
        }
    }

    private async addResumeToTimeline(
        bx: CallAnalysisBitrixService,
        payload: CallReportJobPayload,
        resume: string,
    ): Promise<void> {
        const { bitrix } = await this.pbxService.init(payload.domain);
        // Автор записи — ТОТ, КТО ЗВОНИЛ (телефония), как и менеджер строки
        // в БД выше. Ответственный сущности — запасной вариант: у сделки
        // чужой воронки это чужой сотрудник, и резюме публиковалось от его
        // имени (прод-баг 08.09.2026).
        const responsibleId =
            payload.callerUserId ??
            (await this.getResponsibleId(bitrix, bx, payload));
        const comment =
            `📞 [b]AI-резюме звонка[/b] (активность #${payload.activityId})\n\n` +
            `${resume.slice(0, 3000)}${resume.length > 3000 ? '...' : ''}`;
        await bitrix.timeline.addTimelineComment({
            ENTITY_ID: payload.dealId,
            ENTITY_TYPE:
                payload.entityType === CALL_REPORT_ENTITY_TYPE_LEAD
                    ? CALL_REPORT_ENTITY_TYPE_LEAD
                    : CALL_REPORT_ENTITY_TYPE_DEAL,
            COMMENT: comment,
            AUTHOR_ID: String(responsibleId ?? 1),
        });
    }

    /** Ответственный сущности-владельца: сделка — через bx, лид — crm.lead.get. */
    private async getResponsibleId(
        bitrix: Awaited<ReturnType<PBXService['init']>>['bitrix'],
        bx: CallAnalysisBitrixService,
        payload: CallReportJobPayload,
    ): Promise<number | undefined> {
        // У компании, контакта и звонка без сущности «ответственного сделки» нет.
        if (!isCardEntityType(payload.entityType)) return undefined;
        if (payload.entityType === CALL_REPORT_ENTITY_TYPE_LEAD) {
            const response = (await bitrix.api.call('crm.lead.get', {
                id: payload.dealId,
            })) as { result?: { ASSIGNED_BY_ID?: string | number } };
            const id = Number(response?.result?.ASSIGNED_BY_ID);
            return Number.isFinite(id) && id > 0 ? id : undefined;
        }
        return bx.getDealResponsibleId(payload.dealId);
    }
}
