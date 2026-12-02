import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import {
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { CallReportRetestUseCase } from '../use-cases/call-report-retest.use-case';

/**
 * Test-retest и подписи говорящих (R6, R7): повтор через настоящий сервис
 * повторного прогона с разметкой; запись повтора несёт обе метки, а пара
 * «с подписями ↔ без подписей» в согласие не идёт и считается отдельно.
 */

const DOMAIN = 'april.bitrix24.ru';
const NOW = new Date('2026-09-25T10:00:00.000Z');

const analysis = (extra?: Record<string, unknown>) => ({
    callType: 'presentation',
    productive: true,
    weightedScore: 70,
    sections: [{ section: 'NEEDS', relevance: 100, score: 7 }],
    versions: { prompt: CALL_REPORT_PROMPT_VERSION },
    summary: 'резюме',
    ...(extra ? { extra } : {}),
});

function makeUseCase(options: {
    originalLabelled: boolean;
    rerunLabelled: boolean;
}) {
    const created: Record<string, unknown>[] = [];
    const aiService = {
        findByDomainTypesInPeriod: jest.fn().mockResolvedValue([
            {
                id: '1',
                type: 'agent-analysis',
                transcription_id: 't-1',
                status: 'done',
                user_result: analysis(
                    options.originalLabelled
                        ? { speakerLabels: true }
                        : undefined,
                ),
            },
        ]),
        findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        findByDomainTypeKeys: jest.fn().mockResolvedValue([]),
        create: jest.fn((dto: Record<string, unknown>) => {
            created.push(dto);
            return Promise.resolve({ id: String(created.length) });
        }),
        update: jest.fn().mockResolvedValue({}),
    };
    const row = rowWith(unlabelledSegments(2), { id: 't-1', domain: DOMAIN });
    const speakerLabels = {
        prepareRow: jest.fn().mockResolvedValue({
            row: options.rerunLabelled
                ? { ...row, segments: labelledSegments(2) }
                : row,
            completions: [],
        }),
    };
    const rerunService = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(row) } as never,
        {
            run: jest
                .fn()
                .mockResolvedValue({ ...analysis(), summary: 'повтор' }),
        } as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        {
            resolvePricing: jest
                .fn()
                .mockResolvedValue({ perThousand: 1, byProvider: {} }),
        } as never,
        undefined,
        speakerLabels as never,
    );
    const useCase = new CallReportRetestUseCase(
        aiService as never,
        rerunService,
        {
            resolve: jest.fn().mockResolvedValue({ deepAnalysisModel: null }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({ codes: ['presentation'] }),
        } as never,
    );

    return { useCase, created };
}

describe('CallReportRetestUseCase: подписи говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('исходный разбор без подписей, повтор с подписями — запись повтора с обеими метками, пара не в согласии', async () => {
        const { useCase, created } = makeUseCase({
            originalLabelled: false,
            rerunLabelled: true,
        });

        const result = await useCase.execute({ domain: DOMAIN }, NOW);

        const retest = created.find(
            record => record.type === 'agent-analysis-retest',
        ) as { user_result: Record<string, unknown> };
        expect(retest.user_result).toMatchObject({
            extra: { speakerLabels: true },
            retestSpeakerLabels: { original: false, rerun: true },
        });
        expect(result).toMatchObject({
            rerun: 1,
            pairs: 0,
            speakerLabelsMismatch: 1,
            reused: 0,
            reportId: null,
        });
    });

    it('оба с подписями — пара сравнима и идёт в согласие', async () => {
        const { useCase } = makeUseCase({
            originalLabelled: true,
            rerunLabelled: true,
        });

        const result = await useCase.execute({ domain: DOMAIN }, NOW);

        expect(result).toMatchObject({ pairs: 1, speakerLabelsMismatch: 0 });
    });

    it('оба без подписей — как раньше', async () => {
        const { useCase, created } = makeUseCase({
            originalLabelled: false,
            rerunLabelled: false,
        });

        const result = await useCase.execute({ domain: DOMAIN }, NOW);

        expect(result).toMatchObject({ pairs: 1, speakerLabelsMismatch: 0 });
        const retest = created.find(
            record => record.type === 'agent-analysis-retest',
        ) as { user_result: Record<string, unknown> };
        expect(retest.user_result).not.toHaveProperty('retestSpeakerLabels');
    });
});
