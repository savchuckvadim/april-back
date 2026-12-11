import { Injectable, Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { KnowledgeContentService } from '@lib/ai-rag';
import { CallTypeDefinition, CallTypeRegistryService } from '@lib/call-lib';
import { coldSingleCallTypeOf } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { StructuredLlmGateway } from '@lib/llm-gateway';
import { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    AFTER_PRESENTATION_STRICT_BLOCK,
    buildDeepAnalysisUserContent,
    CALL_DEEP_ANALYSIS_SCHEMA,
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
    renderCallTypeProfile,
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
import { LongCallInputService } from '../long-call/long-call-input.service';
import { withLongCallMark } from '../long-call/long-call-mark.util';
import { sumCompletionUsage } from './call-analysis-usage.util';
import { CallReportSettingsService } from './call-report-settings.service';

/** Тип, под которым ищем методичку, если классификатор промолчал. */
const FALLBACK_CALL_TYPE = 'other';

/**
 * Глубокий разбор звонка (7 разделов, спич, оценки) — то, что раньше
 * присылал внешний агент через POST /agent/calls/{id}/analysis. Теперь
 * считается здесь же, внутри конвейера: внешнего контура больше нет.
 *
 * Инструкция собирается из двух частей:
 * 1) базовый системный промпт из контракта (правила разбора, состав
 *    разделов — строится из констант смарта, рассинхрона быть не может);
 * 2) методички портала из базы знаний kind='call-analysis-{тип звонка}'
 *    (скрипты, критерии оценки, эталонные разборы) — подменяются без
 *    деплоя через админку «База знаний AI».
 *
 * Состав ответа зафиксирован strict JSON-схемой и от текста методички не
 * зависит: методичка влияет на содержание разбора, а не на его формат.
 *
 * Ошибка шага НЕ роняет конвейер (возврат null): транскрипт, первичный
 * RAG-анализ и базовый элемент смарта уже сохранены, разбор дольётся
 * повторным прогоном (writer работает upsert-ом по xmlId).
 *
 * Включение шага решает вызывающий код (processor) по настройкам портала
 * (CallReportSettingsService: портал → env CALL_REPORT_DEEP_ANALYSIS_ENABLED
 * → дефолт) — сервис своего выключателя не имеет.
 */
@Injectable()
export class CallDeepAnalysisService {
    private readonly logger = new Logger(CallDeepAnalysisService.name);

    constructor(
        private readonly llm: StructuredLlmGateway,
        private readonly knowledgeContent: KnowledgeContentService,
        private readonly callTypeRegistry: CallTypeRegistryService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly reportSettings: CallReportSettingsService,
        private readonly longCall: LongCallInputService,
    ) {}

    /**
     * Поправки задания из настроек портала (строгость презентации, правила
     * разбора) — одним чтением; fail-open: не прочитались — без поправок.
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

    /** Ужесточение «5К и хвост» (см. CallFocusAnalysisService) — fail-open. */
    private async buildAfterPresentationBlock(
        domain: string,
        callType: string | null,
    ): Promise<string> {
        if (callType !== 'presentation' && callType !== 'decision') return '';
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return settings.withCheckPresentation
                ? AFTER_PRESENTATION_STRICT_BLOCK
                : '';
        } catch (error) {
            this.logger.warn(
                `Настройки event-sales недоступны (${domain}): ${(error as Error).message}`,
            );
            return '';
        }
    }

    /**
     * Разбор одного звонка. null — шаг не удался; вызывающий код обязан
     * продолжить работу без разбора.
     * passportBlock — «паспорт звонка» слоя 0 (CRM-контекст/направление/
     * история, CallContextBuilderService.renderForPrompt); опционален —
     * без него разбор работает как раньше.
     * options.model — модель VibeCode из настроек портала (deepAnalysisModel).
     * Тип задания — `givenCallType` по правилам разбора портала (правило
     * «один холодный звонок»: call — это cold).
     */
    async run(
        domain: string,
        transcript: string,
        givenCallType: string | null,
        passportBlock?: string,
        options?: { model?: string },
    ): Promise<AgentCallAnalysisDto | null> {
        if (!transcript.trim()) {
            this.logger.warn(
                `Пустой транскрипт (${domain}) — глубокий разбор пропущен`,
            );
            return null;
        }

        try {
            // Длинный разговор идёт текстом «целиком» (сводка, конспект,
            // отрывки); null — полная расшифровка, как раньше. Конспекты
            // после неудачного фокус-разбора берутся из кэша.
            const longInput = await this.longCall.prepare(domain, transcript, {
                model: options?.model,
            });
            const portal = await this.portalPromptOf(domain);
            const callType = coldSingleCallTypeOf(givenCallType, portal.rules);
            const head =
                (await this.buildSystemPrompt(domain, callType, portal)) +
                (await this.buildAfterPresentationBlock(domain, callType));
            // Блок правил разбора портала — только у типов, на которые
            // действует включённое правило; иначе задание прежнее.
            const rules = portalRulesPromptFor(portal, callType);
            const systemPrompt = head + portal.strictnessBlock + rules.block;
            const response = await this.llm.structuredCompletionWithUsage(
                systemPrompt,
                buildDeepAnalysisUserContent(
                    longInput?.texts.whole ?? transcript,
                    callType,
                    passportBlock,
                    callTypeTitleWithRules(portal.rules, callType),
                ),
                'call_deep_analysis',
                CALL_DEEP_ANALYSIS_SCHEMA,
                domain,
                { model: options?.model },
            );

            const dto = plainToInstance(AgentCallAnalysisDto, {
                ...(response.result as Record<string, unknown>),
                // callType не спрашиваем у модели повторно: он уже определён
                // дешёвым классификатором на предыдущем шаге конвейера.
                callType: callType ?? FALLBACK_CALL_TYPE,
                // Расход вызова и подготовки длинного разговора — в колонки
                // ais при приёме.
                usage: sumCompletionUsage([
                    response,
                    ...(longInput?.completions ?? []),
                ]),
                // Цельный разбор читает только методички типа звонка, вид
                // «Скрипт разговора» в него не идёт — процент соответствия
                // скрипту приём обнулит (решение владельца 18.11.2026).
                scriptIncluded: false,
                // Метка правил, блок которых был в задании, — в версии
                // разбора; блока не было — поля нет.
                ...(rules.rulesTag ? { rulesTag: rules.rulesTag } : {}),
            });
            if (longInput) dto.extra = withLongCallMark(dto.extra, longInput);
            this.logger.log(
                `Глубокий разбор (${domain}): оценка ${dto.score ?? '—'}, ` +
                    `разделов ${dto.sections?.length ?? 0}, тип ${dto.callType}`,
            );
            return dto;
        } catch (error) {
            this.logger.warn(
                `Глубокий разбор не выполнен (${domain}): ${(error as Error).message}`,
            );
            return null;
        }
    }

    /**
     * Промпт = базовые правила разбора + профиль этапа продаж + методички
     * портала.
     *
     * Профиль (фокус этапа, приоры актуальности разделов, нормы речи)
     * берётся из реестра типов — того же, что использует классификатор,
     * и подменяемого через базу знаний. Без него холодный звонок
     * оценивался бы по меркам презентации: там, где менеджер правильно
     * НЕ стал презентовать, разбор списывал бы ему баллы.
     *
     * Kind методички тоже берём из профиля (knowledgeKind), а не собираем
     * строкой: у клиентского типа звонка он может быть нестандартным.
     *
     * Правила разбора портала вправе поправить профиль в задании (название
     * этапа, «главное на этапе», норма числа вопросов); без правил профиль
     * как в реестре.
     */
    private async buildSystemPrompt(
        domain: string,
        callType: string | null,
        portal: Pick<PortalPromptSettings, 'rules'>,
    ): Promise<string> {
        const profile = await this.resolveProfile(domain, callType);
        const basePrompt = profile
            ? CALL_DEEP_ANALYSIS_SYSTEM_PROMPT +
              renderCallTypeProfile(
                  callTypeProfileWithRules(portal.rules, callType, profile),
              )
            : CALL_DEEP_ANALYSIS_SYSTEM_PROMPT;
        const kind =
            profile?.knowledgeKind ??
            `call-analysis-${callType ?? FALLBACK_CALL_TYPE}`;
        try {
            const documents = await this.knowledgeContent.readAll(domain, kind);
            const materials = documents
                .filter(doc => doc.kind === kind)
                .map(doc => doc.text.trim())
                .filter(Boolean);
            if (materials.length) {
                this.logger.log(
                    `Методички разбора ${kind} (${domain}): ${materials.length} докум.`,
                );
                return (
                    `${basePrompt}\n\n` +
                    `МАТЕРИАЛЫ КОМПАНИИ (скрипты, критерии оценки, эталонные разборы) — ` +
                    `опирайся на них при оценке:\n\n${materials.join('\n\n---\n\n')}`
                );
            }
            this.logger.log(
                `Методичек ${kind} нет (${domain}) — разбор по базовому промпту`,
            );
        } catch (error) {
            this.logger.warn(
                `База знаний ${kind} недоступна (${domain}): ${(error as Error).message}`,
            );
        }
        return basePrompt;
    }

    /** Профиль типа звонка из реестра; null — тип неизвестен реестру. */
    private async resolveProfile(
        domain: string,
        callType: string | null,
    ): Promise<CallTypeDefinition | null> {
        try {
            const registry = await this.callTypeRegistry.resolve(domain);
            const profile =
                registry.types[callType ?? FALLBACK_CALL_TYPE] ?? null;
            if (!profile) {
                this.logger.warn(
                    `Тип «${callType ?? FALLBACK_CALL_TYPE}» вне реестра (${domain}) — ` +
                        'разбор без калибровки по этапу',
                );
            }
            return profile;
        } catch (error) {
            this.logger.warn(
                `Реестр типов недоступен (${domain}): ${(error as Error).message}`,
            );
            return null;
        }
    }
}
