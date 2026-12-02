import {
    analyzePayload,
    callArgs,
    conversationRows,
    makeAnalysisService,
    makeResolution,
    spyOnAnalysisLog,
} from './conversation-analysis.fixture';
import { DOMAIN } from './conversation-source.fixture';

/**
 * Подтверждённый состав разговора в задании главной записи: ранняя запись
 * кладёт его в задание, главная читает состав без обращения к модели, а если
 * не вышло — собирает разговор обычным путём.
 */

const rows = conversationRows(3);
const [first, , third] = rows;

describe('ранняя запись кладёт состав в задание главной', () => {
    beforeEach(() => {
        spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('в задании номера записей разговора по порядку, остальное задание прежнее', async () => {
        const resolution = makeResolution(rows, { anchorId: 1 });
        const { service, queue } = makeAnalysisService({ resolution });

        await service.route(analyzePayload('1'), first);

        const [, , data, jobId] = callArgs(queue.dispatch);
        expect(data).toMatchObject({
            transcriptionId: '3',
            conversationRecordIds: ['1', '2', '3'],
            activityId: 503,
        });
        expect(jobId).toBe(
            `call-report:${DOMAIN}:analyze:conversation-3-1_2_3`,
        );
    });
});

describe('главная запись по известному составу', () => {
    beforeEach(() => {
        spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('состав есть и запись в нём последняя: читается состав, обычная сборка (проверка моделью) не нужна', async () => {
        const known = makeResolution(rows);
        const { service, source } = makeAnalysisService({ known });

        const route = await service.route(
            analyzePayload('3', { conversationRecordIds: ['1', '2', '3'] }),
            third,
        );

        expect(route).toEqual({ kind: 'main', resolution: known });
        expect(source.resolveKnown).toHaveBeenCalledWith(DOMAIN, [1, 2, 3]);
        expect(source.resolve).not.toHaveBeenCalled();
    });

    it('состава в задании нет (одиночная запись, старое задание): обычный resolve, состав не читается', async () => {
        const resolution = makeResolution(rows);
        const { service, source } = makeAnalysisService({ resolution });

        const route = await service.route(analyzePayload('3'), third);

        expect(route).toEqual({ kind: 'main', resolution });
        expect(source.resolveKnown).not.toHaveBeenCalled();
        expect(source.resolve).toHaveBeenCalledWith(DOMAIN, 3);
    });

    it('запись не последняя в составе — обычный resolve', async () => {
        const resolution = makeResolution(rows, { anchorId: 1 });
        const { service, source } = makeAnalysisService({ resolution });

        await service.route(
            analyzePayload('1', { conversationRecordIds: ['1', '2', '3'] }),
            first,
        );

        expect(source.resolveKnown).not.toHaveBeenCalled();
        expect(source.resolve).toHaveBeenCalledWith(DOMAIN, 1);
    });

    it('строка не готова или не прочиталась (resolveKnown вернул null) — обычный resolve', async () => {
        const resolution = makeResolution(rows);
        const { service, source } = makeAnalysisService({
            resolution,
            known: null,
        });

        const route = await service.route(
            analyzePayload('3', { conversationRecordIds: ['1', '2', '3'] }),
            third,
        );

        expect(source.resolveKnown).toHaveBeenCalledTimes(1);
        expect(source.resolve).toHaveBeenCalledWith(DOMAIN, 3);
        expect(route).toEqual({ kind: 'main', resolution });
    });

    it('пометка у самой записи по-прежнему главнее состава: запись с пометкой не разбирается', async () => {
        const known = makeResolution(rows);
        const { service, source } = makeAnalysisService({
            known,
            records: [
                {
                    id: '20',
                    type: 'conversation-record',
                    status: 'done',
                    transcription_id: '3',
                    user_result: { mainTranscriptionId: 4, order: 3 },
                },
            ],
        });

        const route = await service.route(
            analyzePayload('3', { conversationRecordIds: ['1', '2', '3'] }),
            third,
        );

        expect(route).toEqual({ kind: 'early', mainTranscriptionId: '4' });
        expect(source.resolveKnown).not.toHaveBeenCalled();
    });

    it('режим выключен: состав из задания не читается совсем', async () => {
        const { service, source, ai } = makeAnalysisService({
            enabled: false,
            known: makeResolution(rows),
        });

        const route = await service.route(
            analyzePayload('3', { conversationRecordIds: ['1', '2', '3'] }),
            third,
        );

        expect(route).toEqual({ kind: 'single' });
        expect(source.resolveKnown).not.toHaveBeenCalled();
        expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
    });
});
