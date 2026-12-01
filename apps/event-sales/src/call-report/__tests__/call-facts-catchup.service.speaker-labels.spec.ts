import type { TranscriptionPipelineView } from '@lib/call-lib';
import { CallFactsCatchupService } from '../services/call-facts-catchup.service';
import {
    callArg,
    labelledSegments,
    rowWith,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { noLongCall } from './call-long-input.fake';

/**
 * Ночной догон признаков и подписи говорящих (S6): модель на разметку не
 * тратится (режим stored — только сохранённые подписи, и только при
 * включённой настройке; выключена — без подписей).
 */

const FACTS = {
    outcome: null,
    issues: [],
    prices: [],
    upsell: {},
    selfIntro: {},
    nextStepKind: null,
    objectionTopics: [],
};

const STORED_ROW = rowWith(labelledSegments(2));

function makeService(prepared: TranscriptionPipelineView) {
    const llm = {
        structuredCompletionWithUsage: jest.fn().mockResolvedValue({
            result: FACTS,
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            model: 'bitrix/test',
            provider: 'vibecode',
        }),
    };
    const speakerLabels = {
        prepareRow: jest
            .fn()
            .mockResolvedValue({ row: prepared, completions: [] }),
    };
    const service = new CallFactsCatchupService(
        { findPipelineById: jest.fn().mockResolvedValue(STORED_ROW) } as never,
        llm as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
        noLongCall() as never,
        undefined,
        speakerLabels as never,
    );

    return { service, llm, speakerLabels };
}

describe('CallFactsCatchupService: подписи говорящих', () => {
    it('строка готовится в режиме stored — без вызова модели на разметку', async () => {
        const { service, speakerLabels, llm } = makeService(STORED_ROW);

        await service.run({ transcriptionId: '42', source: {}, model: null });

        expect(speakerLabels.prepareRow).toHaveBeenCalledWith(
            STORED_ROW,
            STORED_ROW.domain,
            'stored',
        );
        expect(callArg(llm.structuredCompletionWithUsage, 1)).toContain(
            'Менеджер: Фраза 0',
        );
    });

    it('настройка выключена (строка пришла без подписей) — догон видит расшифровку без подписей', async () => {
        const plain = rowWith(
            labelledSegments(2).map(segment => ({
                ...segment,
                speaker: 'unknown' as const,
            })),
        );
        const { service, llm } = makeService(plain);

        await service.run({ transcriptionId: '42', source: {}, model: null });

        expect(callArg(llm.structuredCompletionWithUsage, 1)).not.toMatch(
            /Менеджер|Клиент/,
        );
    });
});
