import { Logger } from '@nestjs/common';
import type { AiEntityDto } from '@lib/call-lib';
import { ConversationRecordMarker } from '../conversation-record-marker';
import { fakeAis, type FakeAiRow } from './conversation-analysis.fixture';

/**
 * ConversationRecordMarker.release: запись сама разбирается как главная —
 * её действующая пометка ранней записи получает статус superseded.
 */

const marker = (id: string, over: Record<string, unknown> = {}): FakeAiRow => ({
    id,
    type: 'conversation-record',
    status: 'done',
    transcription_id: '2',
    user_result: { mainTranscriptionId: 3, order: 2 },
    ...over,
});

const asDtos = (rows: FakeAiRow[]) => rows as unknown as AiEntityDto[];

describe('ConversationRecordMarker.release', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('действующая пометка снимается: статус superseded, true', async () => {
        const { ai, rows } = fakeAis([marker('30')]);
        const service = new ConversationRecordMarker(ai as never, new Logger());

        const released = await service.release('2', asDtos(rows));

        expect(released).toBe(true);
        expect(ai.update).toHaveBeenCalledWith('30', { status: 'superseded' });
        expect(rows[0].status).toBe('superseded');
    });

    it('при нескольких пометках снимается только действующая (последняя из неснятых)', async () => {
        const { ai, rows } = fakeAis([
            marker('30', { status: 'superseded' }),
            marker('31'),
        ]);
        const service = new ConversationRecordMarker(ai as never, new Logger());

        await service.release('2', asDtos(rows));

        expect(ai.update).toHaveBeenCalledTimes(1);
        expect(ai.update).toHaveBeenCalledWith('31', { status: 'superseded' });
    });

    it('пометки нет или она уже снята — false, записи не меняются', async () => {
        const { ai, rows } = fakeAis([
            marker('30', { status: 'superseded' }),
            { id: '40', type: 'agent-analysis', transcription_id: '2' },
        ]);
        const service = new ConversationRecordMarker(ai as never, new Logger());

        expect(await service.release('2', asDtos(rows))).toBe(false);
        expect(await service.release('2', [])).toBe(false);
        expect(ai.update).not.toHaveBeenCalled();
    });

    it('сбой записи не бросается: false, пометка остаётся, предупреждение в журнале', async () => {
        const { ai, rows } = fakeAis([marker('30')]);
        ai.update.mockRejectedValue(new Error('база недоступна'));
        const logger = new Logger();
        const warn = jest.spyOn(logger, 'warn').mockImplementation();
        const service = new ConversationRecordMarker(ai as never, logger);

        expect(await service.release('2', asDtos(rows))).toBe(false);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('пометка ранней записи не снята'),
        );
    });
});
