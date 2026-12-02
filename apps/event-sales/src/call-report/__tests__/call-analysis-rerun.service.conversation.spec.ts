import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { singleSourceOf } from '../conversation/conversation-source.util';
import {
    FIRST_QUOTE,
    SECOND_QUOTE,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';

/**
 * Повторный фокус-разбор по разговору из нескольких записей: у разбора-
 * источника есть блок `conversation` — расшифровка для модели берётся из
 * восстановленного источника (склейка по сохранённому составу, без модели), а в
 * результате — состав и источник для сверки цитат. Блока нет — прежнее
 * поведение (его покрывает call-analysis-rerun.service.spec).
 */

const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();
const CONVERSATION_SOURCE = { conversation: restored.block, callType: 'cold' };

function makeService(
    options: { restoredSource?: 'conversation' | 'single' } = {},
) {
    const transcriptionStore = {
        findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW),
    };
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({
            callType: 'cold',
            summary: 'итог',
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
    const contextBuilder = {
        build: jest.fn().mockResolvedValue({}),
        renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
    };
    const llmPrice = {
        resolvePricing: jest
            .fn()
            .mockResolvedValue({ perThousand: 1.5, byProvider: {} }),
    };
    const conversationSource = {
        restore: jest
            .fn()
            .mockResolvedValue(
                options.restoredSource === 'single'
                    ? singleSourceOf(MAIN_ROW)
                    : restored.source,
            ),
    };
    const service = new CallAnalysisRerunService(
        transcriptionStore as never,
        focusAnalysis as never,
        contextBuilder as never,
        llmPrice as never,
        conversationSource as never,
    );

    return { service, focusAnalysis, conversationSource, contextBuilder };
}

describe('CallAnalysisRerunService: разбор по разговору', () => {
    it('модель получает склеенный текст всего разговора, а не одной записи', async () => {
        const { service, focusAnalysis, conversationSource } = makeService();

        await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect(conversationSource.restore).toHaveBeenCalledWith(
            MAIN_ROW,
            restored.block,
        );
        const transcript = (focusAnalysis.run.mock.calls[0] as string[])[1];
        expect(transcript).toBe(restored.source.transcript);
        // Реплики обеих записей, а вторая — на общей оси (после минуты первой).
        expect(transcript).toContain(FIRST_QUOTE);
        expect(transcript).toContain(SECOND_QUOTE);
        expect(transcript).toContain(`[01:30] Клиент: ${SECOND_QUOTE}`);
    });

    it('остальное как у одиночной записи: домен, тип звонка из разбора, паспорт, опции', async () => {
        const { service, focusAnalysis } = makeService();

        await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: 'gpt-x',
        });

        // Реплики для проверки вердиктов методики — склеенные, всего
        // разговора (те же, по которым собран текст для модели).
        expect(focusAnalysis.run).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            restored.source.transcript,
            'cold',
            'ПАСПОРТ',
            { model: 'gpt-x', segments: restored.source.segments },
        );
    });

    it('результат несёт состав и источник: сегменты и длительность всего разговора', async () => {
        const { service } = makeService();

        const outcome = await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect(outcome?.conversation).toEqual({
            block: restored.block,
            source: restored.source,
        });
        expect(outcome?.conversation?.source.durationSec).toBe(120);
        expect(outcome?.conversation?.source.segments).toHaveLength(4);
        expect(outcome?.row).toBe(MAIN_ROW);
        expect(outcome?.usage).toMatchObject({ tokens_count: 1200 });
    });

    it('записи состава не нашлись (источник откатился к одиночной): разбор по главной записи, conversation = null', async () => {
        const { service, focusAnalysis } = makeService({
            restoredSource: 'single',
        });

        const outcome = await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect((focusAnalysis.run.mock.calls[0] as string[])[1]).toBe(
            singleSourceOf(MAIN_ROW).transcript,
        );
        expect(outcome?.conversation).toBeNull();
    });

    it('у разбора-источника нет блока: источник разговора не зовётся, conversation = null', async () => {
        const { service, focusAnalysis, conversationSource } = makeService();

        const outcome = await service.rerun({
            transcriptionId: '2',
            source: { callType: 'cold' },
            model: null,
        });

        expect(conversationSource.restore).not.toHaveBeenCalled();
        expect((focusAnalysis.run.mock.calls[0] as string[])[1]).toBe(
            singleSourceOf(MAIN_ROW).transcript,
        );
        expect(outcome?.conversation).toBeNull();
    });

    it('сбой восстановления пробрасывается: вызывающий считает его сбоем повтора', async () => {
        const { service, conversationSource, focusAnalysis } = makeService();
        conversationSource.restore.mockRejectedValue(new Error('база'));

        await expect(
            service.rerun({
                transcriptionId: '2',
                source: CONVERSATION_SOURCE,
                model: null,
            }),
        ).rejects.toThrow('база');
        expect(focusAnalysis.run).not.toHaveBeenCalled();
    });
});
