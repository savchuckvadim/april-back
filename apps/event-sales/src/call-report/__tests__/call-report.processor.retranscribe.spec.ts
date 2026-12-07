import { Logger } from '@nestjs/common';
import { PortalStubTranscriptError } from '@lib/call-lib';
import { CallReportProcessor } from '../queue/call-report.processor';

/**
 * Процессор очереди звонков: запись-заглушка портала не повторяется Bull
 * (звонок снова берёт сканер), а после повторного распознавания разбор
 * принимается рядом с замещённым старым.
 */
const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 101,
    dealId: 555,
    durationSec: 700,
};

const makeJob = (data: Record<string, unknown>) =>
    ({ id: 'job-1', data, opts: { attempts: 2 }, attemptsMade: 0 }) as never;

const makeDeps = () => {
    const pipeline = {
        executeTranscribe: jest
            .fn()
            .mockResolvedValue({ transcriptionId: '42', provider: 'yandex' }),
        executeAnalyze: jest.fn().mockResolvedValue({
            transcriptionId: '42',
            provider: 'yandex',
            resumeSaved: true,
            recomendationSaved: true,
            callType: 'cold',
        }),
    };
    const dispatcher = { dispatch: jest.fn().mockResolvedValue({}) };
    const analysisIntake = {
        intake: jest.fn().mockResolvedValue({ aiId: '9', smartItemId: 777 }),
    };
    const processor = new CallReportProcessor(
        pipeline as never,
        dispatcher as never,
        { createBaseItem: jest.fn().mockResolvedValue(1) } as never,
        { run: jest.fn() } as never,
        {
            runWithOutcome: jest.fn().mockResolvedValue({
                analysis: { callType: 'cold', score: 8 },
                providerFailure: false,
            }),
        } as never,
        {
            build: jest.fn().mockResolvedValue({
                certainty: 'rich',
                history: [],
                identity: [],
            }),
            renderForPrompt: jest.fn().mockReturnValue('КОНТЕКСТ'),
        } as never,
        analysisIntake as never,
        { run: jest.fn() } as never,
        {
            findPipelineById: jest
                .fn()
                .mockResolvedValue({ id: '42', text: 'алло, здравствуйте' }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                deepAnalysisEnabled: true,
                deepAnalysisModel: null,
                complianceReviewEnabled: false,
            }),
        } as never,
        {
            find: jest.fn().mockResolvedValue({ relatedReportIds: [] }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ codes: ['cold'] }) } as never,
        {
            notifyIfNeeded: jest.fn().mockResolvedValue({
                status: 'skipped',
                kind: null,
                delivered: [],
            }),
        } as never,
    );
    return { processor, pipeline, dispatcher, analysisIntake };
};

describe('CallReportProcessor: заглушка портала в TRANSCRIBE', () => {
    afterEach(() => jest.restoreAllMocks());

    it('задание закрывается без тревоги, ретрая Bull и ANALYZE: строка в error, звонок возьмёт сканер', async () => {
        const { processor, pipeline, dispatcher } = makeDeps();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        pipeline.executeTranscribe.mockRejectedValue(
            new PortalStubTranscriptError('из дела 101', 1, 3),
        );

        await expect(
            processor.handleTranscribe(makeJob(PAYLOAD)),
        ).resolves.toBeUndefined();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'Портал отдал вместо записи звонка заглушку',
            ),
        );
    });

    it('сам разбор после заглушки не запускается (ANALYZE не ставится)', async () => {
        const { processor, pipeline, dispatcher } = makeDeps();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        pipeline.executeTranscribe.mockRejectedValue(
            new PortalStubTranscriptError('из дела 101', 3, 3),
        );
        await processor.handleTranscribe(makeJob(PAYLOAD));
        expect(dispatcher.dispatch).not.toHaveBeenCalledWith(
            'call-report',
            'call-report-analyze',
            expect.anything(),
            expect.anything(),
            expect.anything(),
        );
    });
});

describe('CallReportProcessor: приём разбора после повторного распознавания', () => {
    afterEach(() => jest.restoreAllMocks());

    it('флаг retranscribe приходит в TRANSCRIBE-задание и едет дальше в задание ANALYZE', async () => {
        const { processor, pipeline, dispatcher } = makeDeps();
        await processor.handleTranscribe(
            makeJob({ ...PAYLOAD, retranscribe: true }),
        );
        expect(pipeline.executeTranscribe).toHaveBeenCalledWith(
            expect.objectContaining({ retranscribe: true }),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-analyze',
            expect.objectContaining({
                retranscribe: true,
                transcriptionId: '42',
            }),
            expect.any(String),
            expect.anything(),
        );
    });

    it('«только расшифровка»: ANALYZE не ставится, в журнале — подсказка про переразбор по списку', async () => {
        const { processor, pipeline, dispatcher } = makeDeps();
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        await processor.handleTranscribe(
            makeJob({ ...PAYLOAD, retranscribe: true, textOnly: true }),
        );
        expect(pipeline.executeTranscribe).toHaveBeenCalledWith(
            expect.objectContaining({ retranscribe: true, textOnly: true }),
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(
            'Строка 42: расшифровка заменена, разбор не запускался — обновите переразбором по списку',
        );
    });

    it('textOnly без повторного распознавания не действует — ANALYZE ставится', async () => {
        const { processor, dispatcher } = makeDeps();
        await processor.handleTranscribe(
            makeJob({ ...PAYLOAD, textOnly: true }),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-analyze',
            expect.objectContaining({ transcriptionId: '42' }),
            expect.any(String),
            expect.anything(),
        );
    });

    it('разбор записывается с ignoreSuperseded: старые замещённые записи не держат идемпотентность', async () => {
        const { processor, analysisIntake } = makeDeps();
        await processor.handleAnalyze(
            makeJob({ ...PAYLOAD, transcriptionId: '42', retranscribe: true }),
        );
        expect(analysisIntake.intake).toHaveBeenCalledWith(
            '42',
            'call-report-analyzer',
            expect.objectContaining({ callType: 'cold' }),
            null,
            null,
            { ignoreSuperseded: true },
        );
    });

    it('обычный разбор записывается как раньше — без дополнительных параметров приёма', async () => {
        const { processor, analysisIntake } = makeDeps();
        await processor.handleAnalyze(
            makeJob({ ...PAYLOAD, transcriptionId: '42' }),
        );
        expect(analysisIntake.intake).toHaveBeenCalledWith(
            '42',
            'call-report-analyzer',
            expect.objectContaining({ callType: 'cold' }),
        );
        expect(analysisIntake.intake.mock.calls[0]).toHaveLength(3);
    });
});
