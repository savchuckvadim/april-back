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
 * ConversationAnalysisService.route — найденный состав нельзя взять, не
 * сломав записанные разговоры: запись уже ранняя в другом действующем
 * разговоре (в том числе главная нового состава) или из действующего
 * разговора выпала бы ранняя запись (запись пришла с опозданием и
 * перестроила цепочку). Тогда якорь разбирается отдельно. Рост своего
 * разговора — обычная склейка.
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

/** Действующий разбор разговора у записи `mainId` из записей `ids`. */
const conversationOf = (mainId: string, ids: readonly number[]): FakeAiRow => ({
    id: `3${mainId}0`,
    type: 'agent-analysis',
    status: 'done',
    transcription_id: mainId,
    user_result: {
        conversation: {
            records: ids.map((transcriptionId, index) => ({
                order: index + 1,
                transcriptionId,
                activityId: null,
                offsetSec: index * 60,
                durationSec: 60,
                gapSec: index === 0 ? null : 30,
            })),
        },
    },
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
            `Разговор из нескольких записей (${DOMAIN}): состав 1, 2, 3 не склеивается — запись 1 уже ранняя в разговоре с главной записью 7 — запись разбирается отдельно`,
        );
    });

    it('прежняя главная ранней записи — в новом составе (разговор вырос): склейка идёт', async () => {
        const resolution = makeResolution(rows);
        const { service } = makeAnalysisService({
            resolution,
            records: [markerOf('1', 2), conversationOf('2', [1, 2])],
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

    it('главная нового состава сама ранняя в другом разговоре — якорь разбирается отдельно, задание не ставится', async () => {
        const resolution = makeResolution(rows, { anchorId: 1 });
        const { service, queue, ai } = makeAnalysisService({
            resolution,
            records: [markerOf('3', 8)],
        });

        const route = await service.route(analyzePayload('1'), rows[0]);

        expect(route).toEqual({ kind: 'single' });
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(ai.create).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'запись 3 уже ранняя в разговоре с главной записью 8',
            ),
        );
    });

    it('запись пришла с опозданием: из записанного разговора главной выпала бы ранняя запись — состав не заменяется', async () => {
        // Записанный разговор главной 3 — [5, 3] (запись 5 — из другой
        // карточки, помечена ранней); новый состав [1, 2, 3] её не содержит.
        const resolution = makeResolution(rows, { anchorId: 1 });
        const { service, queue, ai } = makeAnalysisService({
            resolution,
            records: [conversationOf('3', [5, 3]), markerOf('5', 3)],
        });

        const route = await service.route(analyzePayload('1'), rows[0]);

        expect(route).toEqual({ kind: 'single' });
        expect(queue.dispatch).not.toHaveBeenCalled();
        expect(ai.create).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
            `Разговор из нескольких записей (${DOMAIN}): состав 1, 2, 3 не склеивается — из разговора записи 3 выпали бы записи 5 — запись разбирается отдельно`,
        );
    });

    it('то же для главной-якоря: её записанный разговор не заменяется составом без ранней записи', async () => {
        const resolution = makeResolution(rows);
        const { service } = makeAnalysisService({
            resolution,
            records: [conversationOf('3', [5, 3])],
        });

        await expect(
            service.route(analyzePayload('3'), rows[2]),
        ).resolves.toEqual({ kind: 'single' });
    });

    it('записанный разговор главной целиком в новом составе — склейка идёт', async () => {
        const resolution = makeResolution(rows);
        const { service } = makeAnalysisService({
            resolution,
            records: [conversationOf('3', [2, 3]), markerOf('2', 3)],
        });

        await expect(
            service.route(analyzePayload('3'), rows[2]),
        ).resolves.toEqual({ kind: 'main', resolution });
    });
});
