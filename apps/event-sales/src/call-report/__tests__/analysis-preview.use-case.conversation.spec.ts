import { Logger } from '@nestjs/common';
import type { AnalysisPreviewState } from '@lib/call-lib/call-report/analysis-preview';
import { AnalysisPreviewUseCase } from '../use-cases/analysis-preview.use-case';
import {
    dtoWithFirstRecordQuote,
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';

/**
 * Предпросмотр разбора («проверка разбора на звонке») по разговору из
 * нескольких записей: цитата из первой записи с секундой на общей оси проходит
 * сверку, а длительность в итоге — всего разговора. Одиночная запись — как
 * раньше (analysis-preview.use-case.spec).
 */

const DOMAIN = 'test.bitrix24.ru';
const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();

const ACTIVE = {
    callType: 'presentation',
    classifierCallType: 'presentation',
    score: 6,
    sections: [{ section: 'NEEDS', relevance: 100, score: 5 }],
};

const JOB = {
    previewId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    domain: DOMAIN,
    transcriptionId: '2',
};

const makeDeps = (withConversation: boolean) => {
    const store = {
        write: jest.fn((state: AnalysisPreviewState) => Promise.resolve(state)),
    };
    const transcriptionStore = {
        findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW),
    };
    const active = withConversation
        ? { ...ACTIVE, conversation: restored.block }
        : ACTIVE;
    const aiService = {
        findByTranscriptionIds: jest.fn().mockResolvedValue([
            {
                id: '1',
                type: 'agent-analysis',
                status: 'done',
                user_result: active,
            },
        ]),
    };
    const rerun = {
        rerun: jest.fn().mockResolvedValue({
            row: MAIN_ROW,
            dto: dtoWithFirstRecordQuote(),
            usage: {},
            conversation: withConversation ? restored : null,
        }),
    };
    const settings = {
        resolve: jest.fn().mockResolvedValue({ deepAnalysisModel: 'm' }),
    };
    const useCase = new AnalysisPreviewUseCase(
        store as never,
        transcriptionStore as never,
        aiService as never,
        rerun as never,
        settings as never,
    );

    return { useCase, rerun, active };
};

describe('AnalysisPreviewUseCase: разговор из нескольких записей', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('в повторный прогон уходит действующий разбор с составом разговора', async () => {
        const { useCase, rerun, active } = makeDeps(true);

        await useCase.execute(JOB);

        expect(rerun.rerun).toHaveBeenCalledWith(
            expect.objectContaining({ transcriptionId: '2', source: active }),
        );
    });

    it('цитата из первой записи с секундой на общей оси проходит сверку, длительность — всего разговора', async () => {
        const { useCase } = makeDeps(true);

        const state = await useCase.execute(JOB);

        expect(state.status).toBe('done');
        expect(state.result?.durationSec).toBe(120);
        expect(
            state.result?.points.find(point => point.kind === 'need')?.startSec,
        ).toBe(30);
    });

    it('одиночная запись: цитаты первой записи по сегментам записи нет — секунда снимается, длительность записи', async () => {
        const { useCase } = makeDeps(false);

        const state = await useCase.execute(JOB);

        expect(state.result?.durationSec).toBe(60);
        expect(
            state.result?.points.find(point => point.kind === 'need')?.startSec,
        ).toBeNull();
    });
});
