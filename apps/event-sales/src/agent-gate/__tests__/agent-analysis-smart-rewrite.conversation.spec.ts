import type { TranscriptSegment } from '@lib/call-lib';
import { CallReportSmartWriterService } from '@lib/call-lib/call-report/services/call-report-smart-writer.service';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import * as prepareModule from '../services/agent-analysis-prepare.util';
import { AgentAnalysisSmartRewriteService } from '../services/agent-analysis-smart-rewrite.service';

jest.mock(
    '@lib/call-lib/call-report/services/call-report-smart-writer.service',
);

const MockedWriter = CallReportSmartWriterService as jest.MockedClass<
    typeof CallReportSmartWriterService
>;

/**
 * Переписывание карточки при склейке записей: сегменты и длительность для
 * сверки цитат — источника (всего разговора), если он передан, иначе строки
 * записи, как раньше. Метка подписей говорящих не пересчитывается по
 * перечитанным сегментам (T4a): она уже в разборе.
 */

const ROW_SEGMENTS: TranscriptSegment[] = [
    { startSec: 0, endSec: 20, speaker: 'unknown', text: 'вторая' },
];

/** Те же реплики с подписями — сохранены в строку уже после разбора. */
const LABELLED_SEGMENTS: TranscriptSegment[] = [
    { startSec: 0, endSec: 20, speaker: 'manager', text: 'вторая' },
];

const ROW = {
    id: '2',
    domain: 'test.bitrix24.ru',
    activityId: '502',
    callId: 'ext_2',
    callStartedAt: new Date('2026-11-20T10:02:00Z'),
    text: 'вторая',
    segments: ROW_SEGMENTS,
    durationSec: '60',
    entityType: 'deal',
    entityId: '9001',
    userId: '17',
};

const RECORD = {
    id: '18',
    transcription_id: '2',
    provider: 'call-report-analyzer',
    user_result: {
        callType: 'presentation',
        summary: 'итог',
        agentName: 'call-report-analyzer',
        conversation: { records: [] },
    },
};

const makeService = (row: typeof ROW = ROW) => {
    MockedWriter.mockImplementation(
        () =>
            ({
                updateExisting: jest.fn().mockResolvedValue(700),
                lastUpdateFailure: null,
            }) as never,
    );
    const service = new AgentAnalysisSmartRewriteService(
        { findPipelineById: jest.fn().mockResolvedValue(row) } as never,
        {
            update: jest.fn().mockResolvedValue({ id: '18' }),
            findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        } as never,
        {
            init: jest.fn().mockResolvedValue({
                bitrix: {
                    api: {
                        call: jest.fn().mockResolvedValue({
                            result: { COMPANY_ID: '33', ASSIGNED_BY_ID: '317' },
                        }),
                    },
                },
            }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                entityTypeId: 1056,
                typeId: 128,
                ufKeyByCode: {},
                enumItems: {},
            }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ mainDealId: 9001 }) } as never,
        { filterAgentDeals: jest.fn().mockResolvedValue({}) } as never,
    );

    return service;
};

describe('AgentAnalysisSmartRewriteService.rewrite: источник склейки записей', () => {
    afterEach(() => jest.restoreAllMocks());

    it('источник передан: подготовка разбора получает его сегменты и длительность, а не строки записи', async () => {
        const prepare = jest.spyOn(prepareModule, 'prepareAgentAnalysis');
        const source = {
            segments: [
                {
                    startSec: 0,
                    endSec: 20,
                    speaker: 'unknown' as const,
                    text: 'первая',
                },
                {
                    startSec: 60,
                    endSec: 80,
                    speaker: 'unknown' as const,
                    text: 'вторая',
                },
            ],
            durationSec: 120,
        };

        const outcome = await makeService().rewrite(RECORD, source);

        expect(outcome).toEqual({ kind: 'written', itemId: 700 });
        expect(prepare).toHaveBeenCalledWith(
            '2',
            'call-report-analyzer',
            expect.objectContaining({ summary: 'итог' }),
            120,
            expect.anything(),
            source.segments,
        );
    });

    it('источник не передан: сегменты и длительность — строки записи, как раньше', async () => {
        const prepare = jest.spyOn(prepareModule, 'prepareAgentAnalysis');

        await makeService().rewrite(RECORD);

        expect(prepare).toHaveBeenCalledWith(
            '2',
            'call-report-analyzer',
            expect.objectContaining({ summary: 'итог' }),
            60,
            expect.anything(),
            ROW_SEGMENTS,
        );
    });

    it('источник без сегментов (у одной из записей их нет): сверка по длительности разговора, сегментов нет', async () => {
        const prepare = jest.spyOn(prepareModule, 'prepareAgentAnalysis');

        await makeService().rewrite(RECORD, {
            segments: null,
            durationSec: 150,
        });

        expect(prepare).toHaveBeenCalledWith(
            '2',
            'call-report-analyzer',
            expect.anything(),
            150,
            expect.anything(),
            null,
        );
    });
});

describe('AgentAnalysisSmartRewriteService.rewrite: метка подписей говорящих (T4a)', () => {
    afterEach(() => jest.restoreAllMocks());

    /** Разбор, который собрала подготовка для карточки. */
    const preparedOf = (prepare: jest.SpyInstance): AgentCallAnalysisDto =>
        (prepare.mock.results[0] as { value: AgentCallAnalysisDto }).value;

    it.each([
        ['строка записи', undefined],
        [
            'разговор, восстановленный из базы',
            { segments: LABELLED_SEGMENTS, durationSec: 60 },
        ],
    ])(
        '%s с подписями, сохранёнными после разбора, — метки нет, сегменты без подписей',
        async (_title, source) => {
            const prepare = jest.spyOn(prepareModule, 'prepareAgentAnalysis');

            await makeService({ ...ROW, segments: LABELLED_SEGMENTS }).rewrite(
                RECORD,
                source,
            );

            expect(prepare.mock.calls[0][5]).toEqual(ROW_SEGMENTS);
            expect(preparedOf(prepare).extra?.speakerLabels).toBeUndefined();
        },
    );

    it('разбор шёл с подписями — его метка остаётся', async () => {
        const prepare = jest.spyOn(prepareModule, 'prepareAgentAnalysis');

        await makeService().rewrite({
            ...RECORD,
            user_result: {
                ...RECORD.user_result,
                extra: { speakerLabels: true },
            },
        });

        expect(preparedOf(prepare).extra?.speakerLabels).toBe(true);
    });
});
