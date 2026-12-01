import { Logger } from '@nestjs/common';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import type {
    Methodology,
    MethodologyPreviewState,
} from '@lib/call-lib/call-report/methodology';
import { applySpeakerLabels } from '../speaker-labels/speaker-labels-apply.util';
import {
    callArg,
    DOMAIN,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { MethodologyPreviewUseCase } from '../use-cases/methodology-preview.use-case';

/**
 * Проверка черновика методики на звонке и разметка говорящих: проход
 * методики получает ту же размеченную расшифровку, что и штатный разбор.
 */

/** Черновик: один пункт холодного звонка. */
const DRAFT: Methodology = {
    code: 'draft-own',
    title: 'Черновик',
    version: '1.0.0',
    types: ['cold'],
    principles: [],
    checkpoints: [
        {
            code: 'cold.benefit',
            title: 'Назвал выгоду для клиента',
            types: ['cold'],
            evidence: 'quote',
            mandatory: true,
        },
    ],
    caps: [],
    spirals: { enabled: false, minFull: 0, types: [] },
};

const STORED_ROW = rowWith(unlabelledSegments(2));

const LABELLED_ROW: TranscriptionPipelineView = {
    ...STORED_ROW,
    segments: applySpeakerLabels(unlabelledSegments(2), ['manager', 'client']),
};

function makeUseCase(speakerLabels?: unknown) {
    const focusAnalysis = {
        runMethodologyPass: jest.fn().mockResolvedValue({
            result: { checkpoints: [], spirals: null },
            model: 'bitrix/test',
            tokens: 10,
            talkRatioMax: 60,
        }),
    };
    const useCase = new MethodologyPreviewUseCase(
        {
            write: jest.fn((state: MethodologyPreviewState) =>
                Promise.resolve(state),
            ),
        } as never,
        { findPipelineById: jest.fn().mockResolvedValue(STORED_ROW) } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue([
                {
                    id: '900',
                    type: 'agent-analysis',
                    status: 'done',
                    transcription_id: STORED_ROW.id,
                    user_result: { callType: 'cold', score: 6 },
                },
            ]),
        } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        { resolve: jest.fn().mockResolvedValue({}) } as never,
        speakerLabels as never,
    );

    return { useCase, focusAnalysis };
}

const DATA = {
    previewId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    domain: DOMAIN,
    transcriptionId: STORED_ROW.id,
    config: DRAFT,
};

describe('MethodologyPreviewUseCase: разметка говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('проход методики получает расшифровку с подписями', async () => {
        const speakerLabels = {
            ensureSpeakerLabels: jest.fn().mockResolvedValue(LABELLED_ROW),
        };
        const { useCase, focusAnalysis } = makeUseCase(speakerLabels);

        await useCase.execute(DATA);

        expect(speakerLabels.ensureSpeakerLabels).toHaveBeenCalledWith(
            STORED_ROW,
            DOMAIN,
        );
        expect(callArg(focusAnalysis.runMethodologyPass, 1)).toBe(
            '[00:00] Менеджер: Реплика 0\n[00:05] Клиент: Реплика 1',
        );
    });

    it('сервис разметки не подключён — расшифровка как раньше', async () => {
        const { useCase, focusAnalysis } = makeUseCase();

        await useCase.execute(DATA);

        expect(callArg(focusAnalysis.runMethodologyPass, 1)).toBe(
            '[00:00] Реплика 0\n[00:05] Реплика 1',
        );
    });
});
