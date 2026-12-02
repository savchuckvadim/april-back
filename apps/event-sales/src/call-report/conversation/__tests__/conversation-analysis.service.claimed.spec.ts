import {
    analyzePayload,
    conversationRows,
    makeAnalysisService,
    makeResolution,
    spyOnAnalysisLog,
    type FakeAiRow,
} from './conversation-analysis.fixture';
import { DOMAIN } from './conversation-source.fixture';

/**
 * ConversationAnalysisService.route — запись найденного разговора уже входит
 * в другой действующий разговор: молча перепомечать её нельзя, запись-якорь
 * разбирается отдельно. Рост своего разговора (прежняя главная — в новом
 * составе) — обычная склейка.
 */

const rows = conversationRows(3);

/** Действующая пометка ранней записи: её разбор у записи `main`. */
const markerOf = (transcriptionId: string, main: number): FakeAiRow => ({
    id: `2${transcriptionId}0`,
    type: 'conversation-record',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: { mainTranscriptionId: main, order: 1 },
});

describe('ConversationAnalysisService.route — запись уже в другом разговоре', () => {
    let log: ReturnType<typeof spyOnAnalysisLog>;
    beforeEach(() => {
        log = spyOnAnalysisLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('ранняя запись помечена в разговор с другой главной — single, ничего не ставится и не помечается', async () => {
        const resolution = makeResolution(rows);
        const { service, queue, ai } = makeAnalysisService({
            resolution,
            records: [markerOf('1', 7)],
        });

        const route = await service.route(analyzePayload('3'), rows[2]);

        expect(route).toEqual({ kind: 'single' });
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(ai.create).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
            `Разговор из нескольких записей (${DOMAIN}): записи 1 (главная 7) уже входят в другой разговор — состав 1, 2, 3 не склеивается, запись разбирается отдельно`,
        );
    });

    it('прежняя главная ранней записи — в новом составе (разговор вырос): склейка идёт', async () => {
        const resolution = makeResolution(rows);
        const { service } = makeAnalysisService({
            resolution,
            records: [markerOf('1', 2)],
        });

        const route = await service.route(analyzePayload('3'), rows[2]);

        expect(route).toEqual({ kind: 'main', resolution });
    });

    it('ранняя запись другого разговора у якоря-ранней записи: задание главной не ставится', async () => {
        const resolution = makeResolution(rows, { anchorId: 1 });
        const { service, queue } = makeAnalysisService({
            resolution,
            records: [markerOf('2', 9)],
        });

        const route = await service.route(analyzePayload('1'), rows[0]);

        expect(route).toEqual({ kind: 'single' });
        expect(queue.dispatch).not.toHaveBeenCalled();
    });
});
