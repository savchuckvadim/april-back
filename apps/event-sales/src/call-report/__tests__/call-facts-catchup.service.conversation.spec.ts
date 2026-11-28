import { buildFactsCatchupUserContent } from '../contracts/call-report-facts-catchup.contract';
import { CallFactsCatchupService } from '../services/call-facts-catchup.service';
import { singleSourceOf } from '../conversation/conversation-source.util';
import {
    FIRST_QUOTE,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';
import { noLongCall } from './call-long-input.fake';

/**
 * Догон признаков по разговору из нескольких записей: у действующего разбора
 * есть блок `conversation` — текст для модели из восстановленного источника
 * (склейка записей), без блока — расшифровка одной записи, как раньше.
 */

const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();
const FACTS = {
    outcome: null,
    issues: [],
    prices: [],
    upsell: {},
    selfIntro: {},
    nextStepKind: null,
    objectionTopics: [],
};
const SOURCE = { callType: 'presentation', conversation: restored.block };

function makeDeps(restoredSource: 'conversation' | 'single' = 'conversation') {
    const llm = {
        structuredCompletionWithUsage: jest.fn().mockResolvedValue({
            result: FACTS,
            usage: {
                promptTokens: 400,
                completionTokens: 100,
                totalTokens: 500,
            },
            model: 'm',
            provider: 'vibecode',
        }),
    };
    const transcriptionStore = {
        findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW),
    };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue({}),
        renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
    };
    const longCall = noLongCall();
    const conversationSource = {
        restore: jest
            .fn()
            .mockResolvedValue(
                restoredSource === 'single'
                    ? singleSourceOf(MAIN_ROW)
                    : restored.source,
            ),
    };
    const service = new CallFactsCatchupService(
        transcriptionStore as never,
        llm as never,
        contextBuilder as never,
        { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
        longCall as never,
        conversationSource as never,
    );
    const userOf = (): string =>
        (llm.structuredCompletionWithUsage.mock.calls[0] as string[])[1];

    return { service, longCall, conversationSource, userOf };
}

describe('CallFactsCatchupService: разговор из нескольких записей', () => {
    it('текст для модели — склейка записей из восстановленного источника', async () => {
        const { service, userOf, conversationSource } = makeDeps();

        const outcome = await service.run({
            transcriptionId: '2',
            source: SOURCE,
            model: null,
        });

        expect(conversationSource.restore).toHaveBeenCalledWith(
            MAIN_ROW,
            restored.block,
        );
        expect(userOf()).toBe(
            buildFactsCatchupUserContent(
                restored.source.transcript,
                'presentation',
                SOURCE,
                'ПАСПОРТ',
            ),
        );
        expect(userOf()).toContain(FIRST_QUOTE);
        expect(outcome?.facts).toBeDefined();
    });

    it('длинный путь получает склеенный текст, а не одну запись', async () => {
        const { service, longCall } = makeDeps();

        await service.run({
            transcriptionId: '2',
            source: SOURCE,
            model: 'm',
        });

        expect(longCall.prepare).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            restored.source.transcript,
            { model: 'm' },
        );
    });

    it('у разбора нет блока: источник разговора не зовётся, текст одной записи', async () => {
        const { service, userOf, conversationSource } = makeDeps();
        const source = { callType: 'presentation' };

        await service.run({ transcriptionId: '2', source, model: null });

        expect(conversationSource.restore).not.toHaveBeenCalled();
        expect(userOf()).toBe(
            buildFactsCatchupUserContent(
                singleSourceOf(MAIN_ROW).transcript,
                'presentation',
                source,
                'ПАСПОРТ',
            ),
        );
    });

    it('записи состава не нашлись (источник откатился к одиночной): текст главной записи', async () => {
        const { service, userOf } = makeDeps('single');

        await service.run({
            transcriptionId: '2',
            source: SOURCE,
            model: null,
        });

        expect(userOf()).toBe(
            buildFactsCatchupUserContent(
                singleSourceOf(MAIN_ROW).transcript,
                'presentation',
                SOURCE,
                'ПАСПОРТ',
            ),
        );
    });
});
