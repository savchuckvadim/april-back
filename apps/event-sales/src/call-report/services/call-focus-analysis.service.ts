import { Injectable, Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
    CallTypeDefinition,
    CallTypeRegistryService,
    KnowledgeMaterialsService,
    budgetRequests,
    focusBudgetLines,
    isPresentationContour,
    methodologyBudgetLines,
    type TranscriptSegment,
} from '@lib/call-lib';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import type { VibecodeStructuredCompletionWithUsage } from '@lib/vibecode';
import { StructuredLlmGateway, isRetryableLlmError } from '@lib/llm-gateway';
import { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    coldSingleCallTypeOf,
    isColdDemoInTask,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { applyConnectionLostRules } from '../../agent-gate/services/agent-analysis-connection-lost.util';
import { dedupeSectionsWithLog } from '../../agent-gate/services/agent-analysis-sections.util';
import {
    DECISION_CALL_BLOCK,
    EVENT_INVITE_CALL_BLOCK,
    REFINE_CALL_BLOCK,
    renderCallTypeProfile,
    buildDeepAnalysisUserContent,
} from '../contracts/call-deep-analysis.contract';
import {
    callTypeProfileWithRules,
    callTypeTitleWithRules,
} from '../analysis-rules/analysis-rules.util';
import {
    NO_PORTAL_PROMPT_SETTINGS,
    portalPromptSettingsOf,
    portalRulesPromptFor,
    type PortalPromptSettings,
} from '../analysis-rules/portal-prompt.util';
import {
    QUOTE_EVIDENCE_ENABLED,
    afterPresentationBlockFor,
} from '../contracts/call-evidence.contract';
import { promptVersionFor } from '../contracts/call-report-versions.const';
import { sumCompletionUsage } from './call-analysis-usage.util';
import {
    emptyFocusResults,
    focusIncompleteParts,
    mergeFocusResults,
    ownSectionsOf,
    type FocusResultsByKey,
} from './call-focus-assemble.util';
import {
    methodologyRelevanceFor,
    renderMethodologyAnchorsBlock,
} from './call-focus-anchors.util';
import {
    isFocusProviderFailure,
    type CallFocusOutcome,
} from './call-focus-failure.util';
import {
    focusContextFor,
    methodologyContextOf,
    renderFocusMaterials,
    synthesisContextOf,
    type FocusMaterials,
} from './call-focus-materials.util';
import {
    runWaveWithRetry,
    settleWaveCall,
    type WaveAttempt,
    type WaveCall,
    type WaveResult,
    type WaveSettleDeps,
} from './call-focus-retry.util';
import {
    STORED_FOCUS_PASSES_KEY,
    buildStoredFocusPasses,
    storedPassesMatchRules,
    type StoredFocusPasses,
} from './call-focus-stored.util';
import { CallReportSettingsService } from './call-report-settings.service';
import {
    FOCUS_SYNTHESIS_PROMPT,
    renderFocusDigest,
} from '../contracts/call-focus-analysis.contract';
import {
    FOCUS_PASSES,
    SYNTHESIS_PASS,
    buildFocusPasses,
    focusSchemaName,
    type FocusPass,
} from '../contracts/call-focus-passes.contract';
import {
    MethodologyRegistryService,
    type ResolvedMethodology,
} from '@lib/call-lib/call-report/methodology';
import {
    applyMethodologyToDto,
    buildMethodologyPass,
    type MethodologyPassSpec,
} from './call-focus-methodology.util';
import {
    methodologyCompletionsOf,
    runMethodologyGroups,
    settleGroupFailures,
    type MethodologyGroupsDeps,
} from './call-focus-methodology-groups.util';
import {
    runMethodologyVotes,
    unstableLogNote,
} from './call-focus-methodology-votes.util';
import {
    methodologyPassToStore,
    reusableMethodologyPass,
} from './call-focus-methodology-stored.util';
import {
    quoteCheckDepsOf,
    verifyMethodologyOfDto,
    type MethodologyVerifyInput,
    type MethodologyVerifyOutcome,
} from './call-focus-methodology-verify.util';
import { longTokens, longUserContent } from '../long-call/long-call-focus.util';
import { LongCallInputService } from '../long-call/long-call-input.service';
import { withLongCallMark } from '../long-call/long-call-mark.util';

const FALLBACK_CALL_TYPE = 'other';

/**
 * Базовый вид документов базы знаний: скрипты продаж, регламенты,
 * стандарты качества. Подмешивается в КАЖДЫЙ разбор независимо от типа
 * звонка — так загруженные материалы влияют на весь анализ, а не на
 * отдельные поля (запрос владельца 27.08.2026).
 */
export const BASE_KNOWLEDGE_KIND = 'call-analysis-base';

/** Опции запуска фокус-разбора. */
export interface CallFocusRunOptions {
    /** Модель VibeCode из настроек портала (deepAnalysisModel). */
    model?: string;
    /**
     * Сохранённые ответы проходов неполного разбора (догон): такие проходы
     * заново не вызываются. Годность (версия промпта) проверяет вызывающий.
     */
    stored?: StoredFocusPasses;
    /**
     * Задание с цитатами и секундами (focus-v3.4); не задано — по
     * выключателю QUOTE_EVIDENCE_ENABLED. Проверка разбора на звонке из
     * админки включает его явно.
     */
    quoteEvidence?: boolean;
    /** Резать длинный разговор по частям, даже если режим выключен. */
    longParts?: 'force';
    /**
     * Реплики, из которых собран текст расшифровки для модели (у разговора
     * из нескольких записей — склеенные): по ним проверяются вердикты
     * методики (`verify`). Не заданы — проверки кодом без реплик (цитаты
     * искать негде, спорных по ним нет).
     */
    segments?: readonly TranscriptSegment[] | null;
}

/** Ответ одного вызова модели с расходом токенов. */
type FocusCompletion = VibecodeStructuredCompletionWithUsage;

/** Ответ одного прохода методики, запущенного отдельно от разбора. */
export interface CallMethodologyPassOutcome {
    /** Сырой ответ прохода — разбирает parseMethodologyPass. */
    result: unknown;
    /** Модель из ответа; null — не названа. */
    model: string | null;
    /** Токены вызова; null — поставщик не сообщил. */
    tokens: number | null;
    /** Верхняя норма доли речи менеджера для типа; null — не нормируется. */
    talkRatioMax: number | null;
    /**
     * Блок правила холодного звонка был в задании прохода — потребности не
     * оценивались, расчёт методики идёт с той же поправкой, что у штатного
     * разбора. Нет поля — без поправки.
     */
    needsNotAssessed?: boolean;
}

/**
 * МНОГОСЛОЙНЫЙ разбор звонка (Фаза 2 плана call-analysis-v2): четыре
 * параллельных фокус-вызова с узкими схемами (форма / содержание /
 * возражения и цена / закрытие и следующий шаг — см. FOCUS_PASSES) + синтез
 * итоговой картины по их выжимкам. Каждый фокус получает паспорт звонка,
 * профиль типа и методички портала — но отвечает только за свои разделы,
 * поэтому меньше галлюцинирует и глубже копает.
 *
 * Выход собирается в тот же AgentCallAnalysisDto — intake/writer/таймлайн
 * не отличают его от цельного разбора.
 *
 * Устойчивость: упавший фокус не роняет разбор (его разделы просто
 * отсутствуют); минимум два фокуса обязаны выжить, иначе null. Ошибка
 * синтеза тоже не фатальна — итоговые поля остаются пустыми. runWithOutcome
 * отдаёт и причину провала: проходы оборвались на поставщике модели —
 * процессор тогда не зовёт цельную страховку (11.11.2026).
 *
 * Учёт токенов: каждый удавшийся вызов (фокусы и синтез) возвращает usage
 * провайдера; сумма едет в dto.usage — приём разбора кладёт её в колонки
 * ais (tokens_count / price), и расход виден в GET admin/ai-analytics/cost.
 *
 * Включение: CALL_REPORT_ANALYSIS_MODE=focus (processor выбирает между
 * этим сервисом и цельным CallDeepAnalysisService).
 */
@Injectable()
export class CallFocusAnalysisService {
    private readonly logger = new Logger(CallFocusAnalysisService.name);

    constructor(
        private readonly llm: StructuredLlmGateway,
        private readonly materials: KnowledgeMaterialsService,
        private readonly callTypeRegistry: CallTypeRegistryService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly reportSettings: CallReportSettingsService,
        private readonly methodologyRegistry: MethodologyRegistryService,
        private readonly longCall: LongCallInputService,
    ) {}

    /** Методика портала; реестр недоступен — разбор без методики (fail-open). */
    private async resolveMethodology(
        domain: string,
    ): Promise<ResolvedMethodology | null> {
        try {
            return await this.methodologyRegistry.resolve(domain);
        } catch (error) {
            this.logger.warn(
                `Реестр методик недоступен (${domain}): ${(error as Error).message} — разбор без методики`,
            );
            return null;
        }
    }

    /**
     * Блок этапа воронки: доработка и звонок по решению разбираются
     * иначе, чем презентация (доменные правила от владельца 27.08.2026).
     * Доработка — вытащить настоящее возражение из-под «подумаю»;
     * решение — воссоздать ценность и продать цену/предложение;
     * приглашение на мероприятие — польза для специалиста и договорённость,
     * продукт лишь повод (решение владельца 19.10.2026).
     */
    private buildStageBlock(callType: string | null): string {
        if (callType === 'refine') return REFINE_CALL_BLOCK;
        if (callType === 'decision') return DECISION_CALL_BLOCK;
        if (callType === 'event_invite') return EVENT_INVITE_CALL_BLOCK;
        return '';
    }

    /**
     * Поправки задания из настроек портала — строгость презентации и правила
     * разбора — одним чтением; fail-open: не прочитались — без поправок.
     */
    private async portalPromptOf(
        domain: string,
    ): Promise<PortalPromptSettings> {
        try {
            return portalPromptSettingsOf(
                await this.reportSettings.resolve(domain),
            );
        } catch {
            return NO_PORTAL_PROMPT_SETTINGS;
        }
    }

    /**
     * Ужесточение «5К и хвост»: на порталах с обязательной отчётностью
     * после презентации (event-sales `withCheckPresentation`) разбор
     * презентационных/решенческих звонков строже требует закрытие. С
     * цитатами (focus-v3.4) требования к «хвосту» и 5К — только у
     * презентации, правило оценки закрытия — как раньше
     * (afterPresentationBlockFor). Fail-open: настройки не прочитались —
     * разбор без блока.
     */
    private async buildAfterPresentationBlock(
        domain: string,
        callType: string | null,
        quoteEvidence: boolean,
    ): Promise<string> {
        const block = afterPresentationBlockFor(callType, quoteEvidence);
        if (block === '') return '';
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return settings.withCheckPresentation ? block : '';
        } catch (error) {
            this.logger.warn(
                `Настройки event-sales недоступны (${domain}): ${(error as Error).message}`,
            );
            return '';
        }
    }

    /** Только разбор (переразбор, test-retest, догон): null — не собрался. */
    async run(
        ...args: Parameters<CallFocusAnalysisService['runWithOutcome']>
    ): Promise<AgentCallAnalysisDto | null> {
        return (await this.runWithOutcome(...args)).analysis;
    }

    /**
     * Один проход методики по ЗАДАННОМУ конфигу — проверка черновика на
     * готовом звонке из админки. Контекст тот же, что у штатного прохода:
     * материалы базы знаний (общий слой и объявленные методикой), поправки
     * этапа, паспорт звонка. Остальные проходы не вызываются. Ошибку модели
     * бросает — решает вызывающий. Тип задания — `givenCallType` по правилам
     * разбора портала, как у штатного разбора.
     * @returns ответ прохода; null — у методики нет прохода для этого типа
     */
    async runMethodologyPass(
        domain: string,
        transcript: string,
        givenCallType: string | null,
        resolved: ResolvedMethodology,
        passportBlock?: string,
        options?: Pick<CallFocusRunOptions, 'model' | 'longParts'>,
    ): Promise<CallMethodologyPassOutcome | null> {
        const portal = await this.portalPromptOf(domain);
        const callType = coldSingleCallTypeOf(givenCallType, portal.rules);
        const pass = buildMethodologyPass(resolved, callType);
        if (pass === null) return null;
        const long = await this.longCall.prepare(domain, transcript, {
            model: options?.model,
            force: options?.longParts === 'force',
        });
        const text = long?.texts.methodology ?? transcript;
        const materials = await this.buildMaterials(domain, callType, portal, {
            knowledge: resolved.methodology.knowledge,
            relevance: methodologyRelevanceFor(resolved, callType),
        });
        const common = await this.commonTailOf(domain, callType, portal);
        const response = await this.callMethodology(
            pass,
            methodologyContextOf(materials) + common.tail,
            this.buildUserContent(text, callType, portal, passportBlock),
            domain,
            // Повтора у разовой проверки нет — тревогу не откладываем.
            2,
            options?.model,
        );
        return {
            result: response.result,
            model: response.model,
            tokens: longTokens(response.usage?.totalTokens ?? null, long),
            talkRatioMax: materials.talkRatioMax,
            // Как у штатного разбора: блок правила был в задании прохода.
            ...(isColdDemoInTask(common.rulesTag)
                ? { needsNotAssessed: true }
                : {}),
        };
    }

    /**
     * Проверка вердиктов методики (`verify` конфига) по тем же репликам, что
     * видела модель: код по расшифровке и (verify.quotes) короткий запрос к
     * модели тем же шлюзом, доменом и моделью, что у прохода. Методика без
     * verify — ничего не делает. Сбой запроса не бросает.
     */
    verifyMethodology(
        domain: string,
        input: MethodologyVerifyInput,
        model?: string,
    ): Promise<MethodologyVerifyOutcome> {
        return verifyMethodologyOfDto(
            input,
            quoteCheckDepsOf(this.llm, domain, model, message =>
                this.logger.warn(message),
            ),
        );
    }

    /**
     * Общие поправки разбора (этап звонка, требование закрытия хвоста/5К,
     * строгость презентации, правила разбора портала для этого типа) — идут
     * в КАЖДЫЙ проход вместе с материалами. Вместе с текстом — метка правил,
     * блок которых в задании был (нет блока — null). `portal` — поправки
     * портала, прочитанные один раз на весь разбор.
     */
    private async commonTailOf(
        domain: string,
        callType: string | null,
        portal: PortalPromptSettings,
        quoteEvidence = QUOTE_EVIDENCE_ENABLED,
    ): Promise<{ tail: string; rulesTag: string | null }> {
        const head =
            this.buildStageBlock(callType) +
            (await this.buildAfterPresentationBlock(
                domain,
                callType,
                quoteEvidence,
            ));
        const rules = portalRulesPromptFor(portal, callType);
        return {
            tail: head + portal.strictnessBlock + rules.block,
            rulesTag: rules.rulesTag,
        };
    }

    /**
     * Разбор и причина провала — для процессора. options.model — модель
     * VibeCode из настроек портала (deepAnalysisModel). Тип задания —
     * `givenCallType` по правилам разбора портала («один холодный звонок»:
     * call — это cold); так же правится и тип, уточнённый синтезом.
     */
    async runWithOutcome(
        domain: string,
        transcript: string,
        givenCallType: string | null,
        passportBlock?: string,
        options?: CallFocusRunOptions,
    ): Promise<CallFocusOutcome> {
        if (!transcript.trim()) {
            this.logger.warn(
                `Пустой транскрипт (${domain}) — фокус-разбор пропущен`,
            );
            return { analysis: null, providerFailure: false };
        }
        try {
            // Поправки портала — одним чтением на весь разбор; тип задания
            // считается по его правилам.
            const portal = await this.portalPromptOf(domain);
            const callType = coldSingleCallTypeOf(givenCallType, portal.rules);
            // Длинный разговор — проходам тексты по частям; null — как раньше.
            const longInput = await this.longCall.prepare(domain, transcript, {
                model: options?.model,
                force: options?.longParts === 'force',
            });
            // Методика портала (конфиг чек-пунктов): четвёртый проход идёт
            // только на порталах с выбранной методикой и для её типов.
            const resolved = await this.resolveMethodology(domain);
            const methodologyPass: MethodologyPassSpec | null =
                buildMethodologyPass(resolved, callType);
            // Виды, объявленные методикой (факты о продукте, плейбуки), и
            // её приоры актуальности разделов действуют, только когда у
            // звонка есть её проход.
            const materials = await this.buildMaterials(
                domain,
                callType,
                portal,
                methodologyPass && resolved
                    ? {
                          knowledge: resolved.methodology.knowledge,
                          relevance: methodologyRelevanceFor(
                              resolved,
                              callType,
                          ),
                      }
                    : undefined,
            );
            // Задание проходов: прежнее или с цитатами (focus-v3.4).
            const quoteEvidence =
                options?.quoteEvidence ?? QUOTE_EVIDENCE_ENABLED;
            const passes = buildFocusPasses({ quoteEvidence, callType });
            const { tail: commonTail, rulesTag } = await this.commonTailOf(
                domain,
                callType,
                portal,
                quoteEvidence,
            );
            // Якоря шкалы из методики — только проходам, которые ставят
            // оценки, и только когда у методики есть проход для этого типа.
            const scoringTail =
                commonTail +
                (methodologyPass
                    ? renderMethodologyAnchorsBlock(resolved)
                    : '');
            const userContentOf = longUserContent(longInput, transcript, text =>
                this.buildUserContent(text, callType, portal, passportBlock),
            );

            // Ошибки сорвавшихся фокус-проходов — по ним причина провала.
            // Массив свой у каждого вызова: разборы идут параллельно.
            const passErrors: unknown[] = [];
            // Догон неполного разбора приносит сохранённые ответы проходов:
            // такие проходы заново не вызываются (call-focus-stored.util.ts).
            // При длинном пути проходы идут заново: ответы по полному тексту
            // и по частям не смешиваем; с другим набором правил разбора
            // портала — тоже (вызывающий сверяет заранее, здесь — страховка).
            const stored =
                longInput ||
                !options?.stored ||
                !storedPassesMatchRules(options.stored, rulesTag)
                    ? undefined
                    : options.stored;
            // Ответ прохода методики годится, пока у портала та же методика
            // той же версии и тех же пунктов, и только полный.
            const storedMethodology = methodologyPass
                ? reusableMethodologyPass(stored?.methodology, resolved)
                : null;
            const livePasses = passes.filter(pass => !stored?.passes[pass.key]);
            // Проходы идут одновременно; сорвался ровно один и по временной
            // причине — он повторяется (call-focus-retry.util.ts).
            const calls: WaveCall<string, FocusCompletion>[] = [
                ...livePasses.map(pass => ({
                    key: pass.key,
                    run: (attempt: WaveAttempt) =>
                        this.callFocus(
                            pass,
                            focusContextFor(materials, pass.key) + scoringTail,
                            userContentOf(pass.key),
                            domain,
                            attempt,
                            options?.model,
                        ),
                })),
                ...(methodologyPass && !storedMethodology
                    ? [
                          {
                              key: methodologyPass.key,
                              run: (attempt: WaveAttempt) =>
                                  this.callMethodology(
                                      methodologyPass,
                                      methodologyContextOf(materials) +
                                          commonTail,
                                      userContentOf(methodologyPass.key),
                                      domain,
                                      attempt,
                                      options?.model,
                                  ),
                          },
                      ]
                    : []),
            ];
            const wave = await runWaveWithRetry(
                calls,
                isRetryableLlmError,
                key =>
                    this.logger.warn(
                        `Фокус-разбор (${domain}): проход ${key} сорвался один из всех — повтор`,
                    ),
            );
            const responses: (FocusCompletion | null)[] = [];
            const byKey: FocusResultsByKey = emptyFocusResults();
            for (const pass of passes) {
                const kept = stored?.passes[pass.key];
                if (kept) {
                    byKey[pass.key] = kept;
                    continue;
                }
                const response = await this.settle(
                    wave,
                    pass,
                    domain,
                    passErrors,
                );
                responses.push(response);
                byKey[pass.key] = resultOf(response);
            }
            const methodologyResponse =
                methodologyPass && !storedMethodology
                    ? await this.settle(wave, methodologyPass, domain)
                    : null;
            const methodologyResult =
                storedMethodology ?? resultOf(methodologyResponse);

            const survived = Object.values(byKey).filter(Boolean).length;
            if (survived < 2) {
                const providerFailure = isFocusProviderFailure(passErrors);
                this.logger.warn(
                    `Фокус-разбор (${domain}): выжило ${survived}/${passes.length} проходов — результат отброшен` +
                        (providerFailure
                            ? ' (проходы оборвались на поставщике модели)'
                            : ''),
                );
                return { analysis: null, providerFailure };
            }

            // Синтез выставляет итоговую оценку — ему дополнительно идут
            // эталонные разборы РОПа, чтобы шкала не «плавала».
            const synthesisContext =
                synthesisContextOf(materials) + scoringTail;
            const synthesisWave = await runWaveWithRetry(
                [
                    {
                        key: SYNTHESIS_PASS.key,
                        run: (attempt: WaveAttempt) =>
                            this.callSynthesis(
                                byKey,
                                synthesisContext,
                                userContentOf('synthesis'),
                                domain,
                                attempt,
                                options?.model,
                            ),
                    },
                ],
                isRetryableLlmError,
                () =>
                    this.logger.warn(
                        `Фокус-разбор (${domain}): синтез сорвался — повтор`,
                    ),
            );
            const synthesisResponse = await this.settle(
                synthesisWave,
                SYNTHESIS_PASS,
                domain,
            );
            const synthesis = resultOf(synthesisResponse);
            // Что не собралось — по этому списку догон найдёт неполный
            // разбор и доделает его, когда поставщик снова ответит.
            const incompleteParts = focusIncompleteParts(
                byKey,
                synthesis,
                methodologyPass !== null,
                methodologyResult,
            );
            // Расход вызовов ЭТОГО запуска (фокусы, методика, синтез и
            // подготовка длинного разговора): сохранённые проходы оплачены
            // раньше и второй раз не идут.
            const completions = [
                ...responses,
                synthesisResponse,
                // Режим групп методики — каждый запрос отдельно.
                ...methodologyCompletionsOf(methodologyResponse),
                ...(longInput?.completions ?? []),
            ].filter(
                (response): response is FocusCompletion => response !== null,
            );
            const merged = mergeFocusResults({
                byKey,
                synthesis,
                // Каждый проход — только разделы своей зоны (чужие коды от
                // модели отбрасываются); дубли кодов схлопываются ниже.
                sections: passes.flatMap(pass =>
                    this.sectionsOf(byKey[pass.key], pass, domain),
                ),
                callType: callType ?? FALLBACK_CALL_TYPE,
                incompleteParts,
                usage: sumCompletionUsage(completions),
            });
            const dto = plainToInstance(AgentCallAnalysisDto, merged);
            // Тип, уточнённый синтезом, — по тем же правилам портала.
            const refined = coldSingleCallTypeOf(
                dto.callTypeRefined,
                portal.rules,
            );
            if (refined !== dto.callTypeRefined) dto.callTypeRefined = refined;
            // Был ли скрипт разговора в материалах — по сборке, не по
            // ответу модели: без скрипта приём обнулит процент соответствия.
            dto.scriptIncluded = materials.scriptIncluded;
            // Тип, по которому строилось задание с цитатами: «хвост» и 5К в
            // нём только у презентации (журнал приёма сверяет с итоговым).
            if (quoteEvidence) dto.taskCallType = callType;
            // Задание шло с правилами разбора портала — их метка уходит в
            // версии разбора; без правил поля нет, разбор прежний.
            if (rulesTag) dto.rulesTag = rulesTag;
            // Неполный разбор уносит ответы выживших проходов — догону
            // останется позвать только недостающее. Полный их не несёт; при
            // длинном пути не несёт и неполный (ответы по частям — не те).
            if (incompleteParts.length > 0 && !longInput) {
                dto.extra = {
                    ...(dto.extra ?? {}),
                    // Неполный ответ методики (непроверенные группы) не
                    // хранится: догон переспросит проход.
                    [STORED_FOCUS_PASSES_KEY]: buildStoredFocusPasses(
                        byKey,
                        methodologyPassToStore(methodologyResult, resolved),
                        promptVersionFor(quoteEvidence),
                        rulesTag,
                    ),
                };
            }
            if (longInput) dto.extra = withLongCallMark(dto.extra, longInput);
            // Один раздел — одна запись: проход с единственным разрешённым
            // кодом присылал «моменты» приветствия отдельными записями, и в
            // ленту сделки уходили три «Приветствия» (29.10.2026).
            dto.sections = dedupeSectionsWithLog(
                dto.sections,
                `Фокус-разбор (${domain})`,
                this.logger,
            );
            // Обрыв связи — не вина менеджера (26.11.2026): закрытие и отказ,
            // до которых разговор не дошёл, становятся неактуальными ДО
            // ограничителей — иначе ограничитель успел бы срезать их оценку.
            // Страховка правил разбора портала здесь НЕ идёт: она одна, при
            // приёме, на окончательном типе (синтез может его уточнить).
            Object.assign(
                dto,
                applyConnectionLostRules(
                    `Фокус-разбор (${domain})`,
                    dto,
                    this.logger,
                ),
            );
            // Проверка вердиктов методики (verify конфига) — по тем же
            // репликам, что видела модель; без verify ничего не делает.
            const verified = await this.verifyMethodology(
                domain,
                {
                    dto,
                    resolved,
                    passResult: methodologyResult,
                    segments: options?.segments ?? null,
                },
                options?.model,
            );
            if (verified.completions.length > 0) {
                dto.usage = sumCompletionUsage([
                    ...completions,
                    ...verified.completions,
                ]);
            }
            // Ограничители ядра (все порталы) и методика портала: факты из
            // разбора, пункты модели и правил (спорные — «не знаем»),
            // срез оценок до потолков. Блок правила холодного звонка был в
            // задании — потребности не оценивались, ограничители по ним молчат.
            const applied = applyMethodologyToDto(
                dto,
                resolved,
                methodologyResult,
                materials.talkRatioMax,
                verified.verification,
                { needsNotAssessed: isColdDemoInTask(rulesTag) },
            );
            if (applied.capsTriggered > 0 || applied.methodology) {
                const disputed = applied.methodology?.checkpointsDisputed;
                this.logger.log(
                    `Фокус-разбор (${domain}): ограничителей сработало ${applied.capsTriggered} (срезано ${applied.capsApplied})` +
                        (applied.methodology
                            ? `, методика ${applied.methodology.code}: пунктов ${applied.methodology.checkpointsDone}/${applied.methodology.checkpointsTotal}` +
                              (disputed ? `, спорных ${disputed}` : '') +
                              unstableLogNote(
                                  resolved?.methodology ?? null,
                                  applied.methodology,
                              )
                            : ''),
                );
            }
            const keptKeys = Object.keys(stored?.passes ?? {});
            this.logger.log(
                `Фокус-разбор (${domain}): проходов ${survived}/${passes.length}` +
                    (keptKeys.length > 0
                        ? ` (из сохранённых: ${keptKeys.join(', ')})`
                        : '') +
                    `, разделов ${dto.sections?.length ?? 0}, оценка ${dto.score ?? '—'}`,
            );
            return { analysis: dto, providerFailure: false };
        } catch (error) {
            this.logger.warn(
                `Фокус-разбор не выполнен (${domain}): ${(error as Error).message}`,
            );
            return { analysis: null, providerFailure: false };
        }
    }

    /**
     * Материалы базы знаний по проходам + профиль типа звонка. Какие виды и
     * сколько знаков читать — общая таблица бюджетов; что куда подмешать —
     * call-focus-materials.util.ts. Профиль в задании — с поправками правил
     * разбора портала (название этапа, «главное на этапе», норма вопросов).
     * @param methodology что методика портала добавляет звонку: виды
     * материалов и приоры актуальности разделов; нет — прохода методики у
     * звонка нет
     */
    private async buildMaterials(
        domain: string,
        callType: string | null,
        portal: Pick<PortalPromptSettings, 'rules'>,
        methodology?: {
            knowledge?: Readonly<Record<string, string>>;
            relevance?: Readonly<Record<string, number>>;
        },
    ): Promise<FocusMaterials> {
        let profileBlock = '';
        let talkRatioMax: number | null = null;
        let typedKind = `call-analysis-${callType ?? FALLBACK_CALL_TYPE}`;
        try {
            const registry = await this.callTypeRegistry.resolve(domain);
            const known: CallTypeDefinition | null =
                registry.types[callType ?? FALLBACK_CALL_TYPE] ?? null;
            if (known) {
                const profile = callTypeProfileWithRules(
                    portal.rules,
                    callType,
                    known,
                );
                // Приоры методики важнее приоров профиля типа звонка.
                profileBlock = renderCallTypeProfile(
                    methodology?.relevance
                        ? {
                              ...profile,
                              sectionRelevance: {
                                  ...profile.sectionRelevance,
                                  ...methodology.relevance,
                              },
                          }
                        : profile,
                );
                typedKind = profile.knowledgeKind ?? typedKind;
                talkRatioMax = profile.talkRatioNorm?.max ?? null;
            }
        } catch (error) {
            this.logger.warn(
                `Реестр типов недоступен (${domain}): ${(error as Error).message}`,
            );
        }

        const presentation = isPresentationContour(callType);
        const focus = focusBudgetLines({ typedKind, presentation });
        const lines = [
            ...focus,
            ...methodologyBudgetLines(methodology?.knowledge, {
                focus,
                presentation,
            }),
        ];
        const { materials, sharedCutChars } = renderFocusMaterials({
            profileBlock,
            typedKind,
            presentation,
            lines,
            blocks: await this.materials.collect(domain, budgetRequests(lines)),
            talkRatioMax,
        });
        if (sharedCutChars > 0) {
            this.logger.warn(
                `Материалы базы знаний (${domain}): общий слой не поместился, ` +
                    `обрезано ${sharedCutChars} симв. (контекст модели)`,
            );
        }
        return materials;
    }

    /**
     * User-часть — та же, что у цельного разбора: тип словами (название — с
     * учётом правил разбора портала), паспорт, расшифровка.
     */
    private buildUserContent(
        transcript: string,
        callType: string | null,
        portal: Pick<PortalPromptSettings, 'rules'>,
        passportBlock?: string,
    ): string {
        return buildDeepAnalysisUserContent(
            transcript,
            callType,
            passportBlock,
            callTypeTitleWithRules(portal.rules, callType),
        );
    }

    /**
     * Один фокус-проход (ответ + usage). Ошибку бросает: повторять ли проход
     * и что писать в журнал, решает волна (runWaveWithRetry / settle).
     * Тревога «не ответил никто» первой попытки откладывается — одиночный
     * сбой повторяется, и тревожить о нём рано.
     */
    private callFocus(
        pass: Pick<FocusPass, 'prompt' | 'schema'> & { key: string },
        sharedContext: string,
        userContent: string,
        domain: string,
        attempt: WaveAttempt,
        model?: string,
    ): Promise<FocusCompletion> {
        return this.llm.structuredCompletionWithUsage(
            `${pass.prompt}${sharedContext ? `\n${sharedContext}` : ''}`,
            userContent,
            focusSchemaName(pass.key),
            pass.schema,
            domain,
            { model, deferExhaustedAlert: attempt === 1 },
        );
    }

    /**
     * Проход методики: один запрос или (passMode groups) запрос на каждую
     * группу пунктов и спирали — не больше трёх одновременно, ответы
     * склеены в один (call-focus-methodology-groups.util). Сорвавшаяся
     * группа повторяется один раз; не удался и повтор — в журнал и не
     * больше одной тревоги на проход, проход идёт дальше без неё (разбор
     * неполный — focusIncompleteParts). Голосование (passVotes: 3) — три
     * попытки на каждый запрос пунктов через тот же предел
     * (call-focus-methodology-votes.util).
     */
    private callMethodology(
        pass: MethodologyPassSpec,
        sharedContext: string,
        userContent: string,
        domain: string,
        attempt: WaveAttempt,
        model?: string,
    ): Promise<FocusCompletion> {
        if (pass.mode === 'single' && pass.votes === undefined) {
            return this.callFocus(
                pass,
                sharedContext,
                userContent,
                domain,
                attempt,
                model,
            );
        }
        const deps: MethodologyGroupsDeps = {
            // Тревога у запросов групп и попыток голосования всегда
            // отложена (попытка 1): на проход — не больше одной
            // (settleGroupFailures).
            call: request =>
                this.callFocus(
                    {
                        key: pass.key,
                        prompt: request.prompt,
                        schema: request.schema,
                    },
                    sharedContext,
                    userContent,
                    domain,
                    1,
                    model,
                ),
            settleFailures: (failures, passFailed) =>
                settleGroupFailures(
                    failures,
                    passFailed,
                    {
                        label: pass.label,
                        schemaName: focusSchemaName(pass.key),
                        domain,
                        attempt,
                    },
                    this.settleDeps(),
                ),
            warn: message => this.logger.warn(`${message} (${domain})`),
        };
        return pass.mode === 'groups' && pass.votes === undefined
            ? runMethodologyGroups(pass, deps)
            : runMethodologyVotes(pass, deps);
    }

    /** Синтез итоговых полей по выжимкам фокусов (ответ + usage); ошибку бросает. */
    private callSynthesis(
        byKey: Readonly<FocusResultsByKey>,
        sharedContext: string,
        userContent: string,
        domain: string,
        attempt: WaveAttempt,
        model?: string,
    ): Promise<FocusCompletion> {
        const digests = FOCUS_PASSES.map(pass =>
            renderFocusDigest(pass.digestLabel, byKey[pass.key]),
        ).join('\n\n');
        return this.callFocus(
            { ...SYNTHESIS_PASS, prompt: FOCUS_SYNTHESIS_PROMPT },
            sharedContext,
            `ВЫВОДЫ СПЕЦИАЛИЗИРОВАННЫХ РАЗБОРОВ:\n\n${digests}\n\n${userContent}`,
            domain,
            attempt,
            model,
        );
    }

    /**
     * Ответ вызова из волны или null: сбой — в журнал и в `failures`
     * (разбор продолжается без этого прохода); тревога, отложенная на первой
     * попытке, уходит здесь, если повтора не было.
     */
    private settle(
        wave: ReadonlyMap<string, WaveResult<FocusCompletion>>,
        pass: { key: string; label: string; title?: string },
        domain: string,
        failures?: unknown[],
    ): Promise<FocusCompletion | null> {
        return settleWaveCall(
            wave.get(pass.key),
            {
                title: pass.title ?? `Фокус «${pass.label}»`,
                schemaName: focusSchemaName(pass.key),
                domain,
            },
            this.settleDeps(),
            failures,
        );
    }

    /** Журнал и отложенная тревога сорвавшегося вызова. */
    private settleDeps(): WaveSettleDeps {
        return {
            warn: message => this.logger.warn(message),
            reportExhausted: (error, request) =>
                this.llm.reportExhausted(error, request),
        };
    }

    /**
     * Разделы прохода — только коды его зоны: чужой код (модель нарушила
     * enum схемы) отбрасывается с предупреждением, иначе он задвоил бы
     * раздел другого прохода.
     */
    private sectionsOf(
        result: Record<string, unknown> | null,
        pass: FocusPass,
        domain: string,
    ): Record<string, unknown>[] {
        const { own, foreign } = ownSectionsOf(result, pass.key);
        if (foreign.length > 0) {
            this.logger.warn(
                `Фокус-разбор (${domain}), проход «${pass.label}»: чужие разделы ${foreign.join(', ')} отброшены`,
            );
        }
        return own;
    }
}

/** Разобранный JSON ответа провайдера; вызов не удался — null. */
function resultOf(
    response: VibecodeStructuredCompletionWithUsage | null,
): Record<string, unknown> | null {
    return response ? (response.result as Record<string, unknown>) : null;
}
