import { CallReportProcessor } from '../queue/call-report.processor';

/**
 * Подставки процессора очереди для тестов склейки записей: задание, ответ
 * конвейера и процессор со всеми зависимостями-заглушками (настоящих
 * запросов к базе, очереди, модели и Битриксу нет).
 */

export const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 502,
    dealId: 9001,
    durationSec: 700,
    transcriptionId: '42',
    createSmartItem: true,
};

export const makeJob = (data: Record<string, unknown>) =>
    ({
        id: 'job-1',
        data,
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as never;

export const RESULT = {
    transcriptionId: '42',
    provider: 'yandex',
    resumeSaved: false,
    recomendationSaved: false,
    callType: 'cold',
    classifyConfidence: 0.9,
};

export const makeDeps = (
    withConversationService = true,
    passport: object = {
        certainty: 'rich',
        history: [],
        identity: [],
    },
) => {
    const pipeline = { executeAnalyze: jest.fn().mockResolvedValue(RESULT) };
    const baseItem = { createBaseItem: jest.fn().mockResolvedValue(777) };
    const deepAnalysis = { run: jest.fn() };
    const analysis = { callType: 'cold', score: 8 };
    const focusAnalysis = {
        runWithOutcome: jest
            .fn()
            .mockResolvedValue({ analysis, providerFailure: false }),
    };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const transcriptionStore = {
        findPipelineById: jest
            .fn()
            .mockResolvedValue({ id: '42', text: 'алло, здравствуйте' }),
    };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue(passport),
        renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
    };
    const complianceReview = { run: jest.fn().mockResolvedValue(null) };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            deepAnalysisEnabled: true,
            deepAnalysisModel: null,
            complianceReviewEnabled: true,
        }),
    };
    const alerts = {
        notifyIfNeeded: jest.fn().mockResolvedValue({ status: 'skipped' }),
    };
    const repairStore = { markFailed: jest.fn().mockResolvedValue(undefined) };
    const conversationAnalysis = {
        writeMain: jest.fn().mockResolvedValue({
            aiId: '11',
            smartItemId: 888,
            smartInstalled: true,
        }),
        route: jest.fn(),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        { dispatch: jest.fn() } as never,
        baseItem as never,
        deepAnalysis as never,
        focusAnalysis as never,
        contextBuilder as never,
        analysisIntake as never,
        complianceReview as never,
        transcriptionStore as never,
        settingsService as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
        alerts as never,
        undefined,
        undefined,
        undefined,
        undefined,
        repairStore as never,
        withConversationService ? (conversationAnalysis as never) : undefined,
    );

    return {
        processor,
        pipeline,
        baseItem,
        focusAnalysis,
        contextBuilder,
        analysisIntake,
        complianceReview,
        alerts,
        repairStore,
        conversationAnalysis,
        analysis,
    };
};
