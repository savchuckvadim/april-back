import { Logger } from '@nestjs/common';
import { LLM_MODELS } from '@lib/ai-rag';
import {
    CALL_REPORT_CALL_TYPE_CODES,
    CALL_REPORT_CLIENT_STORY_CALL_TYPES,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { ANALYSIS_RULE_SPECS } from '../analysis-rules/analysis-rules.registry';
import {
    analysisRulesTagForType,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import { CALL_AGREED_STEP_BLOCK } from '../contracts/call-agreed-step.contract';
import {
    CALL_CLIENT_STORY_BLOCK,
    CALL_CLIENT_STORY_CLASSIFY_BLOCK,
    CALL_CLIENT_STORY_RULE_VERSION,
} from '../contracts/call-client-story.contract';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';
import { renderClientStoryClassifyFacts } from '../services/client-story/client-story-render.util';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';
import { RULES_DOMAIN } from './analysis-rules.fixture';

/**
 * Правило разбора портала «контекст работы с клиентом» (client_story,
 * 07.12.2026): подключение, типы звонков, порядок блоков и дописка к
 * инструкции классификатора (блок правила, за ним — факты паспорта).
 */

/** Паспорт с полями правила — как его собирает шаг истории клиента. */
const STORY_PASSPORT = {
    callTypePrior: null,
    callReport: {
        eventType: 'Холодный звонок',
        action: 'Состоялся',
        comment: null,
        at: '30.11.2026 09:52',
    },
    story: [],
    shownBefore: { status: 'no' },
};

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
            build: jest.fn().mockResolvedValue(STORY_PASSPORT),
            renderForPrompt: jest.fn().mockReturnValue(''),
            renderClassifyHint: jest.fn().mockReturnValue(null),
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

describe('правило разбора client_story: подключение', () => {
    it('версия 1, все типы, кроме нерелевантного; оба блока — из контракта', () => {
        expect(CALL_CLIENT_STORY_RULE_VERSION).toBe(1);
        expect(CALL_REPORT_CLIENT_STORY_CALL_TYPES).toEqual(
            CALL_REPORT_CALL_TYPE_CODES.filter(code => code !== 'irrelevant'),
        );
        expect(ANALYSIS_RULE_SPECS.client_story).toEqual({
            version: 1,
            callTypes: CALL_REPORT_CLIENT_STORY_CALL_TYPES,
            block: CALL_CLIENT_STORY_BLOCK,
            classifyBlock: CALL_CLIENT_STORY_CLASSIFY_BLOCK,
        });
        expect(renderAnalysisRulesClassifyBlock(['client_story'])).toBe(
            CALL_CLIENT_STORY_CLASSIFY_BLOCK,
        );
    });

    it('блок — у всех типов правила, метка «client-story@1»; нерелевантный и тип не задан — без блока', () => {
        for (const callType of CALL_REPORT_CLIENT_STORY_CALL_TYPES) {
            expect(renderAnalysisRulesBlock(['client_story'], callType)).toBe(
                CALL_CLIENT_STORY_BLOCK,
            );
            expect(analysisRulesTagForType(['client_story'], callType)).toBe(
                'client-story@1',
            );
        }
        for (const callType of ['irrelevant', null]) {
            expect(renderAnalysisRulesBlock(['client_story'], callType)).toBe(
                '',
            );
        }
    });

    it('с другими правилами — последним, в порядке перечня', () => {
        const all = [
            'client_story',
            'agreed_step',
            'connection_lost',
            'cold_demo',
        ] as const;
        expect(renderAnalysisRulesBlock(all, 'cold')).toBe(
            CALL_COLD_DEMO_BLOCK +
                CALL_AGREED_STEP_BLOCK +
                CALL_CLIENT_STORY_BLOCK,
        );
        expect(analysisRulesTagForType(all, 'cold')).toBe(
            'cold-demo@1,agreed-step@1,client-story@1',
        );
        expect(renderAnalysisRulesBlock(all, 'payment')).toBe(
            CALL_CLIENT_STORY_BLOCK,
        );
    });

    it('тексты блоков — правило портала, начинаются с пустой строки', () => {
        for (const block of [
            CALL_CLIENT_STORY_BLOCK,
            CALL_CLIENT_STORY_CLASSIFY_BLOCK,
        ]) {
            expect(
                block.startsWith(
                    '\n\nПРАВИЛО ПОРТАЛА: КОНТЕКСТ РАБОТЫ С КЛИЕНТОМ.\n',
                ),
            ).toBe(true);
        }
        expect(CALL_CLIENT_STORY_BLOCK).toContain(
            'Раздела нет — значит сведений нет: не додумывай.',
        );
        expect(CALL_CLIENT_STORY_CLASSIFY_BLOCK).toContain(
            '«Показ\nраньше не проводился» — веский довод',
        );
    });
});

describe('правило разбора client_story: классификатор', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('правило включено — блок классификатора правила, за ним факты паспорта', async () => {
        const stage = classifyExtraOf({ analysisRules: ['client_story'] });
        await stage.run();

        const facts = renderClientStoryClassifyFacts(STORY_PASSPORT as never);
        expect(facts).toContain('«Холодный звонок» — «Состоялся»');
        expect(stage.extra()).toBe(CALL_CLIENT_STORY_CLASSIFY_BLOCK + facts);
    });

    it.each([{ analysisRules: [] }, { analysisRules: ['agreed_step'] }, {}])(
        'правило выключено (%j) — ни блока, ни фактов, даже если паспорт их несёт',
        async settings => {
            const stage = classifyExtraOf(settings);
            await stage.run();

            expect(stage.extra()).toBeNull();
        },
    );
});
