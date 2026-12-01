import { Logger } from '@nestjs/common';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import { completion } from '../conversation/__tests__/conversation-analysis.fixture';
import { CallReportProcessor } from '../queue/call-report.processor';
import {
    callArg,
    callArgsOf,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';

/**
 * Разметка говорящих в автоконвейере (S4, S8, S9): только у звонков, которые
 * дошли до глубокого разбора (после классификации и гейтов), до первого
 * прохода разбора; приём получает ровно те сегменты, что видела модель; расход
 * разметки — в расход разбора.
 */

const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 101,
    dealId: 555,
    durationSec: 700,
    transcriptionId: '42',
};

const ROW = rowWith(unlabelledSegments(2));

const LABELLED: TranscriptionPipelineView = {
    ...ROW,
    segments: labelledSegments(2),
};

const makeJob = (data: Record<string, unknown>) =>
    ({
        id: 'job-1',
        data,
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as never;

function makeDeps(
    analyzeResult: Record<string, unknown> = {},
    deepAnalysisEnabled = true,
) {
    const pipeline = {
        executeAnalyze: jest.fn().mockResolvedValue({
            transcriptionId: '42',
            provider: 'yandex',
            resumeSaved: false,
            recomendationSaved: false,
            callType: 'cold',
            ...analyzeResult,
        }),
    };
    const focusAnalysis = {
        runWithOutcome: jest.fn().mockResolvedValue({
            analysis: { callType: 'cold', score: 8 },
            providerFailure: false,
        }),
    };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const speakerLabels = {
        prepareRow: jest.fn().mockResolvedValue({
            row: LABELLED,
            completions: [completion(40)],
        }),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        { dispatch: jest.fn() } as never,
        { createBaseItem: jest.fn() } as never,
        { run: jest.fn() } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({
                certainty: 'rich',
                history: [],
                identity: [],
            }),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                deepAnalysisEnabled,
                deepAnalysisModel: null,
                complianceReviewEnabled: false,
            }),
        } as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
        {
            notifyIfNeeded: jest.fn().mockResolvedValue({ status: 'skipped' }),
        } as never,
        undefined,
        undefined,
        undefined,
        undefined,
        { markFailed: jest.fn() } as never,
        undefined,
        speakerLabels as never,
    );

    return {
        processor,
        pipeline,
        focusAnalysis,
        analysisIntake,
        speakerLabels,
    };
}

describe('CallReportProcessor: разметка говорящих у глубокого разбора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('после гейтов и до первого прохода: модель видит подписи, приём — те же сегменты, расход разметки — в разборе', async () => {
        const {
            processor,
            pipeline,
            focusAnalysis,
            analysisIntake,
            speakerLabels,
        } = makeDeps();

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(speakerLabels.prepareRow).toHaveBeenCalledWith(
            ROW,
            PAYLOAD.domain,
            'persist',
        );
        const labelledAt = speakerLabels.prepareRow.mock.invocationCallOrder[0];
        expect(labelledAt).toBeGreaterThan(
            pipeline.executeAnalyze.mock.invocationCallOrder[0],
        );
        expect(labelledAt).toBeLessThan(
            focusAnalysis.runWithOutcome.mock.invocationCallOrder[0],
        );
        expect(callArg(focusAnalysis.runWithOutcome, 1)).toContain(
            'Менеджер: Фраза 0',
        );
        const [, , analysis, allowed, evidence] = callArgsOf(
            analysisIntake.intake,
        ) as [unknown, unknown, { usage?: { tokens: number } }, null, unknown];
        expect(allowed).toBeNull();
        expect(evidence).toEqual({
            segments: LABELLED.segments,
            durationSec: 60,
        });
        expect(analysis.usage?.tokens).toBe(40);
    });

    it.each([
        ['нерелевантный разговор', { irrelevant: true }],
        ['короче порога своего типа', { shortCall: true }],
        [
            'ранняя запись разговора',
            { conversationRecord: { mainTranscriptionId: '43' } },
        ],
    ])('%s — гейт остановил звонок, разметки нет', async (_title, result) => {
        const { processor, speakerLabels, focusAnalysis } = makeDeps(result);

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(speakerLabels.prepareRow).not.toHaveBeenCalled();
        expect(focusAnalysis.runWithOutcome).not.toHaveBeenCalled();
    });

    it('глубокий разбор выключен на портале — разметки нет', async () => {
        const { processor, speakerLabels } = makeDeps({}, false);

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(speakerLabels.prepareRow).not.toHaveBeenCalled();
    });
});
