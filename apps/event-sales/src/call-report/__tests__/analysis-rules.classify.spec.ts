import { Logger } from '@nestjs/common';
import { LLM_MODELS } from '@lib/ai-rag';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';
import { RULES_DOMAIN } from './analysis-rules.fixture';
import {
    STUB_CLASSIFY_BLOCK as CLASSIFY_BLOCK,
    type AnalysisRulesRegistryStub,
} from './analysis-rules.registry.stub';

/**
 * Точка подключения правил разбора портала к классификатору (02.12.2026) —
 * проводка без содержания правила: перечень подменён правилом-заглушкой.
 * Блок классификатора правила доходит до дописки к инструкции
 * классификатора; без правил дописки нет. Вынесено из analysis-rules.hooks
 * по лимиту файла.
 */

jest.mock('../analysis-rules/analysis-rules.registry', () => ({
    ANALYSIS_RULE_SPECS: jest.requireActual<AnalysisRulesRegistryStub>(
        './analysis-rules.registry.stub',
    ).STUB_RULE_SPECS,
}));

const WITH_RULES = {
    presentationStrictness: 'strict',
    analysisRules: ['cold_demo'],
};
const NO_RULES = { presentationStrictness: 'strict', analysisRules: [] };

/** Стадия ANALYZE: что получает классификатор дописками к инструкции. */
function classifyExtraOf(settings: Record<string, unknown>) {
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
                ...settings,
            }),
        } as never,
        { get: jest.fn() } as never,
        { route: jest.fn().mockResolvedValue({ kind: 'single' }) } as never,
    );
    return {
        run: () =>
            useCase.executeAnalyze({
                domain: RULES_DOMAIN,
                activityId: 700,
                dealId: 9001,
                durationSec: 600,
                transcriptionId: '42',
            }),
        extra: () => (classifyStep.run.mock.calls[0] as unknown[])[4],
    };
}

describe('правила разбора: классификатор', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('правило с блоком классификатора — блок в дописке к инструкции', async () => {
        const stage = classifyExtraOf(WITH_RULES);
        await stage.run();

        expect(stage.extra()).toBe(CLASSIFY_BLOCK);
    });

    it.each([NO_RULES, { presentationStrictness: 'strict' }])(
        'без правил (%j) — дописки нет, как раньше',
        async settings => {
            const stage = classifyExtraOf(settings);
            await stage.run();

            expect(stage.extra()).toBeNull();
        },
    );
});
