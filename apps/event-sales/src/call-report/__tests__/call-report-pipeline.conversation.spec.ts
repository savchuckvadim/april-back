import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';
import {
    callArgs,
    conversationRows,
    makeResolution,
} from '../conversation/__tests__/conversation-analysis.fixture';
import { makeAnalysisService } from '../conversation/__tests__/conversation-analysis.fixture';
import type { ConversationRoute } from '../conversation/conversation-route.types';

/**
 * Стадия ANALYZE при склейке записей: классификатор и гейты работают по
 * тексту и длительности разговора, ранняя запись останавливается до
 * классификации, а при ответе «одиночная» (или без сервиса) всё как раньше.
 */

const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 502,
    dealId: 9001,
    durationSec: 30,
    transcriptionId: '2',
};

const CLASSIFICATION = {
    callType: 'cold',
    interlocutorRole: 'client',
    confidence: 0.9,
    reason: 'клиент',
};

/** Главная запись: 30 секунд (короткое продолжение после обрыва). */
const MAIN_ROW = {
    id: '2',
    text: 'Да, слушаю',
    provider: 'yandex',
    durationSec: '30',
    segments: null,
};

const makeDeps = (
    route: ConversationRoute | undefined,
    options: {
        minDurationSecByType?: Record<string, number>;
        /** Модель контура резюме портала; по умолчанию контур выключен. */
        llmModel?: string;
    } = {},
    /** Настоящий сервис склейки вместо двойника route. */
    realService?: unknown,
) => {
    const store = {
        findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW),
    };
    const aiService = { create: jest.fn().mockResolvedValue({ id: '1' }) };
    const llm = {
        analyzeCall: jest
            .fn()
            .mockResolvedValue({ resume: 'резюме', recomendation: 'советы' }),
    };
    const classifyStep = { run: jest.fn().mockResolvedValue(CLASSIFICATION) };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue({ certainty: 'rich' }),
        renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        renderClassifyHint: jest.fn().mockReturnValue(null),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            classifyEnabled: true,
            llmModel: options.llmModel ?? 'none',
            irrelevantConfidence: 0.7,
            ...(options.minDurationSecByType
                ? { minDurationSecByType: options.minDurationSecByType }
                : {}),
        }),
    };
    const conversationAnalysis = {
        route: jest.fn().mockResolvedValue(route),
    };
    const useCase = new CallReportPipelineUseCase(
        {
            init: jest.fn().mockResolvedValue({
                bitrix: {
                    timeline: {
                        addTimelineComment: jest.fn().mockResolvedValue({}),
                    },
                },
            }),
        } as never,
        {} as never,
        store as never,
        aiService as never,
        llm as never,
        classifyStep as never,
        contextBuilder as never,
        settingsService as never,
        { get: jest.fn() } as never,
        (realService ??
            (route === undefined ? undefined : conversationAnalysis)) as never,
    );

    return {
        useCase,
        store,
        aiService,
        llm,
        classifyStep,
        conversationAnalysis,
    };
};

describe('CallReportPipelineUseCase.executeAnalyze: склейка записей', () => {
    afterEach(() => jest.clearAllMocks());

    describe('одиночная запись (single) и сервис не подключён', () => {
        it('single: классификатор получает текст записи, короткий звонок отсекается порогом, в результате нет полей разговора', async () => {
            const { useCase, classifyStep, conversationAnalysis } = makeDeps(
                { kind: 'single' },
                { minDurationSecByType: { cold: 120 } },
            );

            const result = await useCase.executeAnalyze(PAYLOAD);

            expect(conversationAnalysis.route).toHaveBeenCalledWith(
                PAYLOAD,
                MAIN_ROW,
            );
            expect(callArgs(classifyStep.run)[0]).toBe('Да, слушаю');
            expect(result).toEqual({
                transcriptionId: '2',
                provider: 'yandex',
                resumeSaved: false,
                recomendationSaved: false,
                callType: 'cold',
                classifyConfidence: 0.9,
                shortCall: true,
            });
        });

        it('сервиса нет вовсе — то же самое', async () => {
            const { useCase, classifyStep } = makeDeps(undefined, {
                minDurationSecByType: { cold: 120 },
            });

            const result = await useCase.executeAnalyze(PAYLOAD);

            expect(callArgs(classifyStep.run)[0]).toBe('Да, слушаю');
            expect(result.shortCall).toBe(true);
            expect(result.conversation).toBeUndefined();
        });
    });

    describe('главная запись разговора', () => {
        const resolution = () =>
            makeResolution(conversationRows(2), { anchorId: 2 });

        it('классификатор получает склеенную расшифровку всего разговора, а не текст одной записи', async () => {
            const { useCase, classifyStep } = makeDeps({
                kind: 'main',
                resolution: resolution(),
            });

            await useCase.executeAnalyze(PAYLOAD);

            const text = callArgs(classifyStep.run)[0] as string;
            expect(text).toBe(resolution().source.transcript);
            expect(text).toContain('Запись №1 говорит.');
            expect(text).toContain('Запись №2 говорит.');
        });

        it('короткое продолжение после обрыва не отсекается гейтом: порог — по длительности всего разговора', async () => {
            const { useCase } = makeDeps(
                { kind: 'main', resolution: resolution() },
                { minDurationSecByType: { cold: 100 } },
            );

            const result = await useCase.executeAnalyze(PAYLOAD);

            // Записи 30 секунд короче порога 100, а разговор — 120 секунд.
            expect(result.shortCall).toBeUndefined();
            expect(result.callType).toBe('cold');
        });

        it('разговор короче порога своего типа — гейт срабатывает по длительности разговора', async () => {
            const { useCase } = makeDeps(
                { kind: 'main', resolution: resolution() },
                { minDurationSecByType: { cold: 300 } },
            );

            const result = await useCase.executeAnalyze(PAYLOAD);

            expect(result.shortCall).toBe(true);
            expect(result.conversation).toBeUndefined();
        });

        it('длительность разговора неизвестна — гейт порога не применяется, а не берёт длительность одной записи', async () => {
            const unknown = resolution();
            unknown.source = { ...unknown.source, durationSec: null };
            const { useCase } = makeDeps(
                { kind: 'main', resolution: unknown },
                { minDurationSecByType: { cold: 300 } },
            );

            const result = await useCase.executeAnalyze(PAYLOAD);

            expect(result.shortCall).toBeUndefined();
        });

        it('результат несёт разговор для процессора (контур резюме выключен)', async () => {
            const resolved = resolution();
            const { useCase } = makeDeps({
                kind: 'main',
                resolution: resolved,
            });

            const result = await useCase.executeAnalyze(PAYLOAD);

            expect(result.conversation).toBe(resolved);
        });

        it('контур резюме включён: LLM получает склеенный текст, результат несёт разговор', async () => {
            const resolved = resolution();
            const { useCase, llm } = makeDeps(
                { kind: 'main', resolution: resolved },
                { llmModel: 'gigachat' },
            );

            const result = await useCase.executeAnalyze(PAYLOAD);

            const sent = callArgs(llm.analyzeCall)[1] as string;
            expect(sent).toContain('Запись №1 говорит.');
            expect(sent).toContain('ПАСПОРТ');
            expect(result.conversation).toBe(resolved);
        });
    });

    describe('ранняя запись разговора', () => {
        it('останавливается до классификации: ни классификации, ни паспорта, ни записей в базу', async () => {
            const { useCase, classifyStep, aiService, llm } = makeDeps({
                kind: 'early',
                mainTranscriptionId: '3',
            });

            const result = await useCase.executeAnalyze({
                ...PAYLOAD,
                transcriptionId: '1',
            });

            expect(result).toEqual({
                transcriptionId: '1',
                provider: 'yandex',
                resumeSaved: false,
                recomendationSaved: false,
                callType: null,
                conversationRecord: { mainTranscriptionId: '3' },
            });
            expect(classifyStep.run).not.toHaveBeenCalled();
            expect(aiService.create).not.toHaveBeenCalled();
            expect(llm.analyzeCall).not.toHaveBeenCalled();
        });
    });
    describe('склейка записей включена, а разговора нет (настоящий сервис)', () => {
        it.each([
            ['режим выключен', false],
            ['включён, resolve вернул null', true],
        ])(
            '%s: результат тот же, что без сервиса, записей в базе и заданий в очереди нет',
            async (_name, enabled) => {
                const plain = makeDeps(undefined, {
                    minDurationSecByType: { cold: 120 },
                });
                const real = makeAnalysisService({ enabled, resolution: null });
                const withService = makeDeps(
                    undefined,
                    { minDurationSecByType: { cold: 120 } },
                    real.service,
                );

                const expected = await plain.useCase.executeAnalyze(PAYLOAD);
                const actual =
                    await withService.useCase.executeAnalyze(PAYLOAD);

                expect(actual).toEqual(expected);
                expect(withService.classifyStep.run.mock.calls).toEqual(
                    plain.classifyStep.run.mock.calls,
                );
                expect(real.ai.create).not.toHaveBeenCalled();
                expect(real.ai.update).not.toHaveBeenCalled();
                expect(real.queue.dispatch).not.toHaveBeenCalled();
                expect(real.intake.intake).not.toHaveBeenCalled();
            },
        );
    });
});
