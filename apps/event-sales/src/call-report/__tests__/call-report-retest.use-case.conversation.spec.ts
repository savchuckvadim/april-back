import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { CallReportRetestUseCase } from '../use-cases/call-report-retest.use-case';
import {
    FIRST_QUOTE,
    SECOND_QUOTE,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';

/**
 * Перепроверка (test-retest) по разговору из нескольких записей: текст для
 * модели — склейка из повторного прогона, итог пишется записью
 * `agent-analysis-retest` как раньше. Без блока в разборе — одна запись.
 */

const DOMAIN = 'test.bitrix24.ru';
const NOW = new Date('2026-09-25T10:00:00.000Z');
const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();

const analysis = {
    callType: 'presentation',
    productive: true,
    weightedScore: 70,
    sections: [{ section: 'NEEDS', relevance: 100, score: 7 }],
    objections: [],
    versions: { prompt: CALL_REPORT_PROMPT_VERSION },
    summary: 'резюме',
};

function makeUseCase(withConversation: boolean) {
    const created: Record<string, unknown>[] = [];
    const original = {
        id: '1',
        type: 'agent-analysis',
        transcription_id: '2',
        status: 'done',
        user_result: withConversation
            ? { ...analysis, conversation: restored.block }
            : analysis,
    };
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue([original]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        findByDomainTypeKeys: jest.fn().mockResolvedValue([]),
        create: jest.fn((dto: Record<string, unknown>) => {
            created.push(dto);

            return Promise.resolve({ id: String(created.length) });
        }),
        update: jest.fn().mockResolvedValue({}),
    };
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({
            ...analysis,
            weightedScore: 60,
            usage: {
                tokens: 1200,
                promptTokens: 1000,
                completionTokens: 200,
                calls: 4,
                callsWithUsage: 4,
                model: 'gpt-x',
            },
        }),
    };
    const conversationSource = {
        restore: jest.fn().mockResolvedValue(restored.source),
    };
    const rerunService = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW) } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        {
            resolvePricing: jest
                .fn()
                .mockResolvedValue({ perThousand: 1.5, byProvider: {} }),
        } as never,
        conversationSource as never,
    );
    const useCase = new CallReportRetestUseCase(
        aiService as never,
        rerunService,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ deepAnalysisModel: 'gpt-x' }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ codes: ['cold', 'presentation'] }),
        } as never,
    );

    return { useCase, focusAnalysis, created, conversationSource };
}

describe('CallReportRetestUseCase: разговор из нескольких записей', () => {
    it('модель получает склеенный текст всего разговора', async () => {
        const { useCase, focusAnalysis, conversationSource } =
            makeUseCase(true);

        await useCase.execute({ domain: DOMAIN }, NOW);

        expect(conversationSource.restore).toHaveBeenCalledWith(
            MAIN_ROW,
            restored.block,
        );
        const transcript = (focusAnalysis.run.mock.calls[0] as string[])[1];
        expect(transcript).toBe(restored.source.transcript);
        expect(transcript).toContain(FIRST_QUOTE);
        expect(transcript).toContain(SECOND_QUOTE);
    });

    it('итог — запись agent-analysis-retest, как раньше: без состава разговора в нагрузке', async () => {
        const { useCase, created } = makeUseCase(true);

        await useCase.execute({ domain: DOMAIN }, NOW);

        const retest = created.find(
            record => record.type === 'agent-analysis-retest',
        ) as { transcription_id: string; user_result: Record<string, unknown> };
        expect(retest.transcription_id).toBe('2');
        expect(retest.user_result).toMatchObject({
            retestOf: '1',
            agentName: 'call-report-retest',
        });
        expect(retest.user_result.conversation).toBeUndefined();
    });

    it('у разбора нет блока: текст одной записи, источник разговора не зовётся', async () => {
        const { useCase, focusAnalysis, conversationSource } =
            makeUseCase(false);

        await useCase.execute({ domain: DOMAIN }, NOW);

        expect(conversationSource.restore).not.toHaveBeenCalled();
        const transcript = (focusAnalysis.run.mock.calls[0] as string[])[1];
        expect(transcript).not.toContain(FIRST_QUOTE);
        expect(transcript).toContain(SECOND_QUOTE);
    });
});
