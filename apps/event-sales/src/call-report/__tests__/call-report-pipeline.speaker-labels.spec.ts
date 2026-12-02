import { Logger } from '@nestjs/common';
import { LLM_MODELS } from '@lib/ai-rag';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import {
    callArg,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';

/**
 * Стадия ANALYZE и разметка говорящих (S4): разметки здесь нет — она у
 * глубокого разбора, после гейтов. Классификация, склейка записей и контур
 * резюме видят ровно то же, что до разметки, при любой настройке и даже если
 * подписи у строки уже сохранены.
 */

const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 700,
    dealId: 9001,
    durationSec: 600,
    transcriptionId: '42',
};

const CLASSIFICATION = {
    callType: 'cold',
    interlocutorRole: 'client',
    confidence: 0.9,
    reason: 'клиент',
};

function makeDeps(
    row: TranscriptionPipelineView,
    speakerLabelsEnabled: boolean,
) {
    const classifyStep = { run: jest.fn().mockResolvedValue(CLASSIFICATION) };
    const llm = {
        analyzeCall: jest
            .fn()
            .mockResolvedValue({ resume: null, recomendation: null }),
    };
    const conversationAnalysis = {
        route: jest.fn().mockResolvedValue({ kind: 'single' }),
    };
    const useCase = new CallReportPipelineUseCase(
        {} as never,
        {} as never,
        { findPipelineById: jest.fn().mockResolvedValue(row) } as never,
        { create: jest.fn() } as never,
        llm as never,
        classifyStep as never,
        {
            build: jest.fn().mockResolvedValue(null),
            renderForPrompt: jest.fn(),
            renderClassifyHint: jest.fn(),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                classifyEnabled: true,
                // Контур резюме включён: видно, какую расшифровку он получает.
                llmModel: LLM_MODELS[0],
                irrelevantConfidence: 0.7,
                speakerLabelsEnabled,
            }),
        } as never,
        { get: jest.fn() } as never,
        conversationAnalysis as never,
    );

    return { useCase, classifyStep, llm, conversationAnalysis };
}

describe('CallReportPipelineUseCase.executeAnalyze: без подписей говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([true, false])(
        'подписи сохранены, настройка %s: классификатор — обычный текст, склейка и контур резюме — без подписей',
        async enabled => {
            const row = rowWith(labelledSegments(2));
            const { useCase, classifyStep, llm, conversationAnalysis } =
                makeDeps(row, enabled);

            await useCase.executeAnalyze(PAYLOAD);

            expect(callArg(classifyStep.run, 0)).toBe(row.text);
            const routed = callArg(
                conversationAnalysis.route,
                1,
            ) as TranscriptionPipelineView;
            expect(routed.segments?.map(item => item.speaker)).toEqual([
                'unknown',
                'unknown',
            ]);
            expect(callArg(llm.analyzeCall, 1)).toBe(
                '[00:00] Фраза 0 без подписи говорящего\n[00:05] Фраза 1 без подписи говорящего',
            );
        },
    );

    it('подписей нет — строка та же (тот же объект), всё как раньше', async () => {
        const row = rowWith(unlabelledSegments(2));
        const { useCase, classifyStep, conversationAnalysis } = makeDeps(
            row,
            true,
        );

        await useCase.executeAnalyze(PAYLOAD);

        expect(callArg(conversationAnalysis.route, 1)).toBe(row);
        expect(callArg(classifyStep.run, 0)).toBe(row.text);
    });
});
