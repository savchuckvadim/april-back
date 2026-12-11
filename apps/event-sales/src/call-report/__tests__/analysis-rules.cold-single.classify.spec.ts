import { Logger } from '@nestjs/common';
import { LLM_MODELS } from '@lib/ai-rag';
import { CALL_CLIENT_STORY_CLASSIFY_BLOCK } from '../contracts/call-client-story.contract';
import { CALL_COLD_SINGLE_CLASSIFY_BLOCK } from '../contracts/call-cold-single.contract';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';
import { RULES_DOMAIN } from './analysis-rules.fixture';

/**
 * Стадия ANALYZE и правило портала «один холодный звонок» (cold_single,
 * 11.12.2026): классификатор получает блок правила дописью к инструкции и
 * набор правил портала — по нему шаг классификации сливает тип call в cold.
 * Без правила дописки нет.
 */

/** Стадия ANALYZE: что получает шаг классификации. */
function classifyStageOf(settings: Record<string, unknown>) {
    const classifyStep = {
        run: jest.fn().mockResolvedValue({
            callType: 'cold',
            interlocutorRole: 'client',
            confidence: 0.9,
            reason: 'клиент',
        }),
    };
    const useCase = new CallReportPipelineUseCase(
        {} as never,
        {} as never,
        {
            findPipelineById: jest.fn().mockResolvedValue({
                id: '42',
                domain: RULES_DOMAIN,
                text: 'текст',
                provider: 'yandex',
                segments: null,
            }),
        } as never,
        { create: jest.fn() } as never,
        {
            analyzeCall: jest
                .fn()
                .mockResolvedValue({ resume: null, recomendation: null }),
        } as never,
        classifyStep as never,
        {
            build: jest.fn().mockResolvedValue(null),
            renderForPrompt: jest.fn(),
            renderClassifyHint: jest.fn(),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                classifyEnabled: true,
                llmModel: LLM_MODELS[0],
                irrelevantConfidence: 0.7,
                presentationStrictness: 'strict',
                ...settings,
            }),
        } as never,
        { get: jest.fn() } as never,
        { route: jest.fn().mockResolvedValue({ kind: 'single' }) } as never,
    );
    const args = () => classifyStep.run.mock.calls[0] as unknown[];
    return {
        run: () =>
            useCase.executeAnalyze({
                domain: RULES_DOMAIN,
                activityId: 700,
                dealId: 9001,
                durationSec: 600,
                transcriptionId: '42',
            }),
        /** Дописка к инструкции классификатора (5-й аргумент шага). */
        extra: () => args()[4],
        /** Правила разбора портала (7-й аргумент шага). */
        rules: () => args()[6],
    };
}

describe('правило разбора cold_single: стадия классификации', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('правило включено — блок правила в дописке к инструкции, набор правил уходит в шаг', async () => {
        const stage = classifyStageOf({ analysisRules: ['cold_single'] });
        await stage.run();

        expect(stage.extra()).toBe(CALL_COLD_SINGLE_CLASSIFY_BLOCK);
        expect(stage.rules()).toEqual(['cold_single']);
    });

    it('с «контекстом работы с клиентом» — блок холодного перед его блоком', async () => {
        const stage = classifyStageOf({
            analysisRules: ['cold_single', 'client_story'],
        });
        await stage.run();

        // Паспорта в этом прогоне нет — фактов правила client_story тоже.
        expect(stage.extra()).toBe(
            CALL_COLD_SINGLE_CLASSIFY_BLOCK + CALL_CLIENT_STORY_CLASSIFY_BLOCK,
        );
    });

    it.each([
        { analysisRules: [] },
        { analysisRules: ['no_question_norm', 'cold_demo'] },
        {},
    ])('правило выключено (%j) — дописки нет', async settings => {
        const stage = classifyStageOf(settings);
        await stage.run();

        expect(stage.extra()).toBeNull();
    });
});
