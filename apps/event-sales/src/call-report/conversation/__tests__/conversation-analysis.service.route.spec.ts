import {
    analyzePayload,
    callArgs,
    conversationRows,
    makeAnalysisService,
    makeResolution,
    spyOnAnalysisLog,
    type FakeAiRow,
} from './conversation-analysis.fixture';
import { DOMAIN } from './conversation-source.fixture';

const rows = conversationRows(3);
const [first, , third] = rows;

const markerRecord = (
    transcriptionId: string,
    mainTranscriptionId: number,
): FakeAiRow => ({
    id: '20',
    type: 'conversation-record',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: { mainTranscriptionId, order: 1 },
});

describe('ConversationAnalysisService.route', () => {
    let log: ReturnType<typeof spyOnAnalysisLog>;
    beforeEach(() => {
        log = spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('режим выключен', () => {
        it('single без единого обращения к базе, источнику разговора и очереди', async () => {
            const { service, source, queue, ai } = makeAnalysisService({
                enabled: false,
            });

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'single' });
            expect(source.isEnabled).toHaveBeenCalledTimes(1);
            expect(source.resolve).not.toHaveBeenCalled();
            expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
            expect(ai.create).not.toHaveBeenCalled();
            expect(ai.update).not.toHaveBeenCalled();
            expect(queue.dispatch).not.toHaveBeenCalled();
        });
    });

    describe('включён, а resolve вернул null (одиночная запись)', () => {
        it('single; новых записей и заданий нет', async () => {
            const { service, source, queue, ai } = makeAnalysisService({
                resolution: null,
            });

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'single' });
            expect(source.resolve).toHaveBeenCalledWith(DOMAIN, 1);
            expect(ai.create).not.toHaveBeenCalled();
            expect(ai.update).not.toHaveBeenCalled();
            expect(queue.dispatch).not.toHaveBeenCalled();
        });
    });

    describe('главная запись', () => {
        it('main с результатом сборки; ничего не пишется и не ставится', async () => {
            const resolution = makeResolution(rows);
            const { service, queue, ai } = makeAnalysisService({ resolution });

            const route = await service.route(analyzePayload('3'), third);

            expect(route).toEqual({ kind: 'main', resolution });
            expect(ai.create).not.toHaveBeenCalled();
            expect(queue.dispatch).not.toHaveBeenCalled();
        });
    });

    describe('ранняя запись', () => {
        it('ставит разбор главной записи в очередь с ожидаемым номером задания и помечает себя', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const {
                service,
                queue,
                rows: stored,
            } = makeAnalysisService({
                resolution,
            });

            const route = await service.route(
                analyzePayload('1', { ignoreDurationGate: true }),
                first,
            );

            expect(route).toEqual({ kind: 'early', mainTranscriptionId: '3' });
            expect(queue.dispatch).toHaveBeenCalledTimes(1);
            const [queueName, jobName, data, jobId, options] = callArgs(
                queue.dispatch,
            );
            expect(queueName).toBe('call-report');
            expect(jobName).toBe('call-report-analyze');
            expect(jobId).toBe(
                `call-report:${DOMAIN}:analyze:conversation-3-1_2_3`,
            );
            expect(data).toMatchObject({
                domain: DOMAIN,
                transcriptionId: '3',
                activityId: 503,
                dealId: 9001,
                createSmartItem: true,
                ignoreDurationGate: true,
            });
            expect(options).toMatchObject({ attempts: 2 });
            const markers = stored.filter(
                row => row.type === 'conversation-record',
            );
            expect(markers).toHaveLength(1);
            expect(markers[0]).toMatchObject({
                transcription_id: '1',
                user_result: { mainTranscriptionId: 3, order: 1 },
            });
        });

        it('помечается только сама ранняя запись, остальные записи разговора не трогаются', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const { service, rows: stored } = makeAnalysisService({
                resolution,
            });

            await service.route(analyzePayload('1'), first);

            expect(stored.map(row => String(row.transcription_id))).toEqual([
                '1',
            ]);
        });

        it('единственный одиночный разбор ранней записи снимается', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const { service, rows: stored } = makeAnalysisService({
                resolution,
                records: [
                    {
                        id: '10',
                        type: 'agent-analysis',
                        status: 'done',
                        transcription_id: '1',
                    },
                ],
            });

            await service.route(analyzePayload('1'), first);

            expect(stored.find(row => row.id === '10')?.status).toBe(
                'superseded',
            );
        });

        it('пометка уже есть (повторное задание): разбор не идёт, очередь и база не трогаются, resolve не зовётся', async () => {
            const { service, source, queue, ai } = makeAnalysisService({
                records: [markerRecord('1', 3)],
            });

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'early', mainTranscriptionId: '3' });
            expect(source.resolve).not.toHaveBeenCalled();
            expect(queue.dispatch).not.toHaveBeenCalled();
            expect(ai.create).not.toHaveBeenCalled();
            expect(ai.update).not.toHaveBeenCalled();
        });

        it('замещённая пометка запись не останавливает', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const { service } = makeAnalysisService({
                resolution,
                records: [{ ...markerRecord('1', 2), status: 'superseded' }],
            });

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'early', mainTranscriptionId: '3' });
        });

        it('главную запись не поставить (нет номера активности): single, ничего не помечено', async () => {
            const brokenRows = conversationRows(2);
            brokenRows[1] = { ...brokenRows[1], activityId: null };
            const resolution = makeResolution(brokenRows, { anchorId: 1 });
            const { service, queue, ai } = makeAnalysisService({ resolution });

            const route = await service.route(
                analyzePayload('1'),
                brokenRows[0],
            );

            expect(route).toEqual({ kind: 'single' });
            expect(queue.dispatch).not.toHaveBeenCalled();
            expect(ai.create).not.toHaveBeenCalled();
            expect(log.warn).toHaveBeenCalledWith(
                expect.stringContaining('разбор главной не поставить'),
            );
        });

        it('очередь недоступна: single, пометка не создана, ошибка в журнале', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const { service, queue, ai } = makeAnalysisService({ resolution });
            queue.dispatch.mockRejectedValue(new Error('Redis недоступен'));

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'single' });
            expect(ai.create).not.toHaveBeenCalled();
            expect(log.warn).toHaveBeenCalledWith(
                expect.stringContaining('Redis недоступен'),
            );
        });

        it('пометка не записалась после постановки: single (запись разберётся отдельно), ошибка в журнале', async () => {
            const resolution = makeResolution(rows, { anchorId: 1 });
            const { service, queue, ai } = makeAnalysisService({ resolution });
            ai.create.mockRejectedValue(new Error('база недоступна'));

            const route = await service.route(analyzePayload('1'), first);

            expect(route).toEqual({ kind: 'single' });
            expect(queue.dispatch).toHaveBeenCalledTimes(1);
            expect(log.warn).toHaveBeenCalledWith(
                expect.stringContaining('база недоступна'),
            );
        });
    });

    it('сбой источника разговора (исключение) — single, а не падение задания', async () => {
        const { service, source } = makeAnalysisService();
        source.resolve.mockRejectedValue(new Error('сбой'));

        await expect(
            service.route(analyzePayload('1'), first),
        ).resolves.toEqual({ kind: 'single' });
    });
});
