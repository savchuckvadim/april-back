import { Logger } from '@nestjs/common';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import type {
    Methodology,
    MethodologyPreviewState,
} from '@lib/call-lib/call-report/methodology';
import {
    callArg,
    DOMAIN,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';
import { MethodologyPreviewUseCase } from '../use-cases/methodology-preview.use-case';

/**
 * Проверка черновика методики на звонке и подписи говорящих (S4, S7):
 * размечается только после проверок (звонок разобран), и только на этот
 * прогон — режим memory, проверка ничего не пишет.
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
    segments: labelledSegments(2),
};

const ANALYSIS = {
    id: '900',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: STORED_ROW.id,
    user_result: { callType: 'cold', score: 6 },
};

function makeUseCase(
    speakerLabels?: { prepareRow: jest.Mock },
    records: unknown[] = [ANALYSIS],
) {
    const focusAnalysis = {
        runMethodologyPass: jest.fn().mockResolvedValue({
            result: { checkpoints: [], spirals: null },
            model: 'bitrix/test',
            tokens: 10,
            talkRatioMax: 60,
        }),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue(SETTINGS),
    };
    const useCase = new MethodologyPreviewUseCase(
        {
            write: jest.fn((state: MethodologyPreviewState) =>
                Promise.resolve(state),
            ),
        } as never,
        { findPipelineById: jest.fn().mockResolvedValue(STORED_ROW) } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue(records),
        } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        settingsService as never,
        speakerLabels as never,
    );

    return { useCase, focusAnalysis, settingsService };
}

/** Настройки портала: разметка включена (вызывающий читает их сам). */
const SETTINGS = { speakerLabelsEnabled: true, deepAnalysisModel: null };

const DATA = {
    previewId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    domain: DOMAIN,
    transcriptionId: STORED_ROW.id,
    config: DRAFT,
};

const labeller = () => ({
    prepareRow: jest
        .fn()
        .mockResolvedValue({ row: LABELLED_ROW, completions: [] }),
});

describe('MethodologyPreviewUseCase: подписи говорящих', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('после проверок — режим memory, проход методики видит подписи', async () => {
        const speakerLabels = labeller();
        const { useCase, focusAnalysis, settingsService } =
            makeUseCase(speakerLabels);

        await useCase.execute(DATA);

        // Настройки читаются один раз — для модели и для разметки (T1).
        expect(settingsService.resolve).toHaveBeenCalledTimes(1);
        expect(speakerLabels.prepareRow).toHaveBeenCalledWith(
            STORED_ROW,
            DOMAIN,
            'memory',
            SETTINGS,
        );
        expect(callArg(focusAnalysis.runMethodologyPass, 1)).toBe(
            '[00:00] Менеджер: Фраза 0 без подписи говорящего\n[00:05] Клиент: Фраза 1 без подписи говорящего',
        );
    });

    it('звонок не разобран — проверка отказывает до разметки, модель на подписи не зовётся', async () => {
        const speakerLabels = labeller();
        const { useCase, focusAnalysis } = makeUseCase(speakerLabels, []);

        const state = await useCase.execute(DATA);

        expect(state.status).toBe('failed');
        expect(speakerLabels.prepareRow).not.toHaveBeenCalled();
        expect(focusAnalysis.runMethodologyPass).not.toHaveBeenCalled();
    });

    it('разметка не подключена — расшифровка как раньше', async () => {
        const { useCase, focusAnalysis } = makeUseCase();

        await useCase.execute(DATA);

        expect(callArg(focusAnalysis.runMethodologyPass, 1)).toBe(
            '[00:00] Фраза 0 без подписи говорящего\n[00:05] Фраза 1 без подписи говорящего',
        );
    });
});
