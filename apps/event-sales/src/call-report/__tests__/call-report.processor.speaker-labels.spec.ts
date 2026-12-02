import { Logger } from '@nestjs/common';
import {
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    completion,
    conversationRows,
    makeResolution,
} from '../conversation/__tests__/conversation-analysis.fixture';
import { fakeGateway } from '../conversation/__tests__/conversation-model.fixture';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import { CallReportProcessor } from '../queue/call-report.processor';
import { applySpeakerLabels } from '../speaker-labels/speaker-labels-apply.util';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import {
    alternatingLabels,
    callArg,
    callArgsOf,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';

/**
 * Разметка говорящих в автоконвейере (S4, S8, S9, R4, R7): только у звонков,
 * которые дошли до глубокого разбора (после классификации и гейтов), до
 * первого прохода разбора; приём получает ровно те сегменты, что видела
 * модель; расход разметки — в расход разбора. Выключена — ни лишних чтений,
 * ни других аргументов приёма, чем до разметки.
 */

const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 101,
    dealId: 555,
    durationSec: 700,
    transcriptionId: '42',
};

const ROW = rowWith(unlabelledSegments(2));

const LABELLED: TranscriptionPipelineView = {
    ...ROW,
    segments: labelledSegments(2),
};

const makeJob = (data: Record<string, unknown>) =>
    ({
        id: 'job-1',
        data,
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as never;

interface DepsOptions {
    analyzeResult?: Record<string, unknown>;
    deepAnalysisEnabled?: boolean;
    speakerLabelsEnabled?: boolean;
    /** Разметка: двойник, настоящий сервис или не подключена. */
    labeller?: 'mock' | 'real' | 'none';
    rows?: readonly TranscriptionPipelineView[];
}

function makeDeps(options: DepsOptions = {}) {
    const rows = options.rows ?? [ROW];
    const pipeline = {
        executeAnalyze: jest.fn().mockResolvedValue({
            transcriptionId: '42',
            provider: 'yandex',
            resumeSaved: false,
            recomendationSaved: false,
            callType: 'cold',
            ...options.analyzeResult,
        }),
    };
    const focusAnalysis = {
        runWithOutcome: jest.fn().mockResolvedValue({
            analysis: { callType: 'cold', score: 8 },
            providerFailure: false,
        }),
    };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const store = {
        findPipelineById: jest.fn((id: string) =>
            Promise.resolve(rows.find(row => row.id === id) ?? rows[0]),
        ),
        saveSegments: jest.fn().mockResolvedValue(true),
    };
    const settingsService = {
        resolve: jest.fn().mockResolvedValue({
            deepAnalysisEnabled: options.deepAnalysisEnabled ?? true,
            deepAnalysisModel: null,
            complianceReviewEnabled: false,
            speakerLabelsEnabled: options.speakerLabelsEnabled ?? true,
            ownOrgNames: [],
        }),
    };
    const model = fakeGateway(alternatingLabels);
    const mock = {
        prepareRow: jest.fn((row: TranscriptionPipelineView) =>
            Promise.resolve({
                row: {
                    ...row,
                    segments: applySpeakerLabels(row.segments ?? [], [
                        'manager',
                        'client',
                    ]),
                },
                completions: [completion(40)],
            }),
        ),
    };
    const kind = options.labeller ?? 'mock';
    const speakerLabels =
        kind === 'mock'
            ? mock
            : kind === 'real'
              ? new SpeakerLabelsService(model.gateway as never, store as never)
              : undefined;
    const conversationAnalysis = {
        writeMain: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 1 }),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        { dispatch: jest.fn() } as never,
        { createBaseItem: jest.fn() } as never,
        { run: jest.fn() } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({
                certainty: 'rich',
                history: [],
                identity: [],
            }),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        store as never,
        settingsService as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
        {
            notifyIfNeeded: jest.fn().mockResolvedValue({ status: 'skipped' }),
        } as never,
        undefined,
        undefined,
        undefined,
        undefined,
        { markFailed: jest.fn() } as never,
        conversationAnalysis as never,
        speakerLabels as never,
    );

    return {
        processor,
        pipeline,
        focusAnalysis,
        analysisIntake,
        store,
        settingsService,
        model,
        mock,
        conversationAnalysis,
    };
}

describe('CallReportProcessor: разметка говорящих у глубокого разбора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('после гейтов и до первого прохода: модель видит подписи, приём — те же сегменты, расход разметки — в разборе', async () => {
        const { processor, pipeline, focusAnalysis, analysisIntake, mock } =
            makeDeps();

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(mock.prepareRow).toHaveBeenCalledWith(
            ROW,
            PAYLOAD.domain,
            'persist',
            expect.objectContaining({ speakerLabelsEnabled: true }),
        );
        const labelledAt = mock.prepareRow.mock.invocationCallOrder[0];
        expect(labelledAt).toBeGreaterThan(
            pipeline.executeAnalyze.mock.invocationCallOrder[0],
        );
        expect(labelledAt).toBeLessThan(
            focusAnalysis.runWithOutcome.mock.invocationCallOrder[0],
        );
        expect(callArg(focusAnalysis.runWithOutcome, 1)).toContain(
            'Менеджер: Фраза 0',
        );
        // Проверка вердиктов методики (wrong_speaker) — по тем же
        // размеченным репликам, что видела модель.
        expect(callArg(focusAnalysis.runWithOutcome, 4)).toEqual({
            model: undefined,
            segments: LABELLED.segments,
        });
        const [, , analysis, allowed, evidence] = callArgsOf(
            analysisIntake.intake,
        ) as [unknown, unknown, { usage?: { tokens: number } }, null, unknown];
        expect(allowed).toBeNull();
        expect(evidence).toEqual({
            segments: LABELLED.segments,
            durationSec: 60,
        });
        expect(analysis.usage?.tokens).toBe(40);
    });

    it.each([
        ['нерелевантный разговор', { irrelevant: true }],
        ['короче порога своего типа', { shortCall: true }],
        [
            'ранняя запись разговора',
            { conversationRecord: { mainTranscriptionId: '43' } },
        ],
    ])('%s — гейт остановил звонок, разметки нет', async (_title, result) => {
        const { processor, mock, focusAnalysis } = makeDeps({
            analyzeResult: result,
        });

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(mock.prepareRow).not.toHaveBeenCalled();
        expect(focusAnalysis.runWithOutcome).not.toHaveBeenCalled();
    });

    it('глубокий разбор выключен на портале — разметки нет', async () => {
        const { processor, mock } = makeDeps({ deepAnalysisEnabled: false });

        await processor.handleAnalyze(makeJob(PAYLOAD));

        expect(mock.prepareRow).not.toHaveBeenCalled();
    });

    describe('настройка выключена, настоящий сервис (R4)', () => {
        it('ни лишнего чтения настроек и строк, ни модели; приём — с теми же аргументами, что до разметки', async () => {
            const before = makeDeps({
                labeller: 'none',
                speakerLabelsEnabled: false,
            });
            const after = makeDeps({
                labeller: 'real',
                speakerLabelsEnabled: false,
            });

            await before.processor.handleAnalyze(makeJob(PAYLOAD));
            await after.processor.handleAnalyze(makeJob(PAYLOAD));

            expect(after.settingsService.resolve).toHaveBeenCalledTimes(
                before.settingsService.resolve.mock.calls.length,
            );
            expect(after.store.findPipelineById).toHaveBeenCalledTimes(
                before.store.findPipelineById.mock.calls.length,
            );
            expect(after.model.calls).toHaveLength(0);
            expect(after.store.saveSegments).not.toHaveBeenCalled();
            expect(after.analysisIntake.intake.mock.calls).toEqual(
                before.analysisIntake.intake.mock.calls,
            );
            expect(callArgsOf(after.analysisIntake.intake)).toHaveLength(3);
            expect(after.focusAnalysis.runWithOutcome.mock.calls).toEqual(
                before.focusAnalysis.runWithOutcome.mock.calls,
            );
        });

        it('подписи сохранены — снимаются на месте: модель без подписей, приёму — эти же сегменты', async () => {
            const { processor, focusAnalysis, analysisIntake, model } =
                makeDeps({
                    labeller: 'real',
                    speakerLabelsEnabled: false,
                    rows: [LABELLED],
                });

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(callArg(focusAnalysis.runWithOutcome, 1)).not.toMatch(
                /Менеджер|Клиент/,
            );
            // Проверке вердиктов — реплики со снятыми подписями: сторона
            // неизвестна, «слова не той стороны» не ставится.
            expect(callArg(focusAnalysis.runWithOutcome, 4)).toEqual({
                model: undefined,
                segments: unlabelledSegments(2),
            });
            expect(callArg(analysisIntake.intake, 4)).toEqual({
                segments: unlabelledSegments(2),
                durationSec: 60,
            });
            expect(model.calls).toHaveLength(0);
        });

        it('разговор: записи не перечитываются, разговор — как собрал первичный разбор', async () => {
            const rows = conversationRows(2).map(row =>
                withoutSpeakerLabels(row),
            );
            const resolution = makeResolution(rows);
            const { processor, store, conversationAnalysis } = makeDeps({
                labeller: 'real',
                speakerLabelsEnabled: false,
                rows,
                analyzeResult: {
                    transcriptionId: '2',
                    conversation: resolution,
                },
            });

            await processor.handleAnalyze(
                makeJob({ ...PAYLOAD, transcriptionId: '2' }),
            );

            // Только чтение строки самого процессора.
            expect(store.findPipelineById).toHaveBeenCalledTimes(1);
            expect(callArg(conversationAnalysis.writeMain, 3)).toBe(resolution);
        });
    });

    it('настройка включена, настоящий сервис (T1): разметка не читает настройки сама — их читает только процессор', async () => {
        const before = makeDeps({ labeller: 'none' });
        const after = makeDeps({ labeller: 'real' });

        await before.processor.handleAnalyze(makeJob(PAYLOAD));
        await after.processor.handleAnalyze(makeJob(PAYLOAD));

        expect(after.model.calls).toHaveLength(1);
        expect(after.settingsService.resolve).toHaveBeenCalledTimes(
            before.settingsService.resolve.mock.calls.length,
        );
    });

    it('разговор, настройка включена (R7): записать уходит размеченный разговор, а не собранный первичным разбором', async () => {
        const rows = conversationRows(2).map(row => withoutSpeakerLabels(row));
        const resolution = makeResolution(rows);
        const { processor, focusAnalysis, conversationAnalysis } = makeDeps({
            rows,
            analyzeResult: { transcriptionId: '2', conversation: resolution },
        });

        await processor.handleAnalyze(
            makeJob({ ...PAYLOAD, transcriptionId: '2' }),
        );

        const written = callArg(
            conversationAnalysis.writeMain,
            3,
        ) as ConversationResolution;
        expect(written).not.toBe(resolution);
        expect(written.source.transcript).toContain(
            'Менеджер: Запись №1 говорит.',
        );
        expect(callArg(focusAnalysis.runWithOutcome, 1)).toBe(
            written.source.transcript,
        );
        // Расход разметки — вместе с проверками разговора.
        expect(written.completions).toHaveLength(2);
    });
});
