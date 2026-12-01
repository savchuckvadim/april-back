import { Logger } from '@nestjs/common';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import { fakeGateway } from '../conversation/__tests__/conversation-model.fixture';
import { applySpeakerLabels } from '../speaker-labels/speaker-labels-apply.util';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import {
    alternatingLabels,
    callArg,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';

/**
 * Стадия ANALYZE и разметка говорящих: подписи ставятся до первого прохода
 * по расшифровке (склейка записей, классификация), классификатор видит
 * подписи, а при выключенной настройке всё ровно как раньше.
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

const STORED_ROW = rowWith(unlabelledSegments(2), {
    text: 'Реплика 0 Реплика 1',
});

const LABELLED_ROW: TranscriptionPipelineView = {
    ...STORED_ROW,
    segments: applySpeakerLabels(unlabelledSegments(2), ['manager', 'client']),
};

interface PipelineDeps {
    store: {
        findPipelineById: jest.Mock;
        saveSegments: jest.Mock;
    };
    settingsService: { resolve: jest.Mock };
}

/** Конвейер на подставных зависимостях; `labellerOf` — сервис разметки или ничего. */
function makeDeps(
    speakerLabelsEnabled: boolean,
    labellerOf?: (deps: PipelineDeps) => unknown,
) {
    const store = {
        findPipelineById: jest.fn().mockResolvedValue(STORED_ROW),
        saveSegments: jest.fn().mockResolvedValue(undefined),
    };
    const classifyStep = { run: jest.fn().mockResolvedValue(CLASSIFICATION) };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            classifyEnabled: true,
            // Контур резюме выключен: стадия кончается после классификации.
            llmModel: 'none',
            irrelevantConfidence: 0.7,
            speakerLabelsEnabled,
            ownOrgNames: [],
            deepAnalysisModel: null,
        }),
    };
    const conversationAnalysis = {
        route: jest.fn().mockResolvedValue({ kind: 'single' }),
    };
    const useCase = new CallReportPipelineUseCase(
        {} as never,
        {} as never,
        store as never,
        { create: jest.fn() } as never,
        { analyzeCall: jest.fn() } as never,
        classifyStep as never,
        {
            build: jest.fn().mockResolvedValue(null),
            renderForPrompt: jest.fn(),
            renderClassifyHint: jest.fn(),
        } as never,
        settingsService as never,
        { get: jest.fn() } as never,
        conversationAnalysis as never,
        undefined,
        labellerOf?.({ store, settingsService }) as never,
    );

    return { useCase, store, classifyStep, conversationAnalysis };
}

describe('CallReportPipelineUseCase.executeAnalyze: разметка говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('подписи ставятся до склейки записей и классификации, дальше идёт размеченная строка', async () => {
        const speakerLabels = {
            ensureSpeakerLabels: jest.fn().mockResolvedValue(LABELLED_ROW),
        };
        const { useCase, classifyStep, conversationAnalysis } = makeDeps(
            true,
            () => speakerLabels,
        );

        await useCase.executeAnalyze(PAYLOAD);

        expect(speakerLabels.ensureSpeakerLabels).toHaveBeenCalledWith(
            STORED_ROW,
            PAYLOAD.domain,
        );
        const labelledAt =
            speakerLabels.ensureSpeakerLabels.mock.invocationCallOrder[0];
        expect(labelledAt).toBeLessThan(
            conversationAnalysis.route.mock.invocationCallOrder[0],
        );
        expect(labelledAt).toBeLessThan(
            classifyStep.run.mock.invocationCallOrder[0],
        );
        expect(conversationAnalysis.route).toHaveBeenCalledWith(
            PAYLOAD,
            LABELLED_ROW,
        );
    });

    it('классификатор получает расшифровку с подписями «Менеджер» / «Клиент»', async () => {
        const speakerLabels = {
            ensureSpeakerLabels: jest.fn().mockResolvedValue(LABELLED_ROW),
        };
        const { useCase, classifyStep } = makeDeps(true, () => speakerLabels);

        await useCase.executeAnalyze(PAYLOAD);

        expect(callArg(classifyStep.run, 0)).toBe(
            '[00:00] Менеджер: Реплика 0\n[00:05] Клиент: Реплика 1',
        );
    });

    it('настройка выключена — ни модели, ни записи, классификатор и склейка получают то же, что без разметки', async () => {
        const model = fakeGateway(alternatingLabels);
        const baseline = makeDeps(false);
        const labelled = makeDeps(
            false,
            deps =>
                new SpeakerLabelsService(
                    deps.settingsService as never,
                    model.gateway as never,
                    deps.store as never,
                ),
        );

        const before = await baseline.useCase.executeAnalyze(PAYLOAD);
        const after = await labelled.useCase.executeAnalyze(PAYLOAD);

        expect(after).toEqual(before);
        expect(model.calls).toHaveLength(0);
        expect(labelled.store.saveSegments).not.toHaveBeenCalled();
        expect(labelled.classifyStep.run.mock.calls).toEqual(
            baseline.classifyStep.run.mock.calls,
        );
        expect(callArg(labelled.classifyStep.run, 0)).toBe(
            'Реплика 0 Реплика 1',
        );
        expect(callArg(labelled.conversationAnalysis.route, 1)).toBe(
            STORED_ROW,
        );
    });

    it('настройка включена — настоящий сервис размечает и сохраняет до классификации', async () => {
        const model = fakeGateway(alternatingLabels);
        const { useCase, store, classifyStep } = makeDeps(
            true,
            deps =>
                new SpeakerLabelsService(
                    deps.settingsService as never,
                    model.gateway as never,
                    deps.store as never,
                ),
        );

        await useCase.executeAnalyze(PAYLOAD);

        expect(model.calls).toHaveLength(1);
        expect(store.saveSegments).toHaveBeenCalledWith(
            '42',
            LABELLED_ROW.segments,
        );
        expect(store.saveSegments.mock.invocationCallOrder[0]).toBeLessThan(
            classifyStep.run.mock.invocationCallOrder[0],
        );
        expect(callArg(classifyStep.run, 0)).toContain('Менеджер:');
    });

    it('сервис разметки не подключён — строка из базы как есть, классификатору обычный текст', async () => {
        const { useCase, classifyStep, conversationAnalysis } = makeDeps(true);

        await useCase.executeAnalyze(PAYLOAD);

        expect(callArg(conversationAnalysis.route, 1)).toBe(STORED_ROW);
        expect(callArg(classifyStep.run, 0)).toBe('Реплика 0 Реплика 1');
    });
});
