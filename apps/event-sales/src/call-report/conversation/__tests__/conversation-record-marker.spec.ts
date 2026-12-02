import { Logger } from '@nestjs/common';
import { ConversationRecordMarker } from '../conversation-record-marker';
import {
    conversationRows,
    fakeAis,
    spyOnAnalysisLog,
    type FakeAiRow,
} from './conversation-analysis.fixture';

const rows = conversationRows(3);

const analysis = (transcriptionId: string, id: string): FakeAiRow => ({
    id,
    type: 'agent-analysis',
    status: 'done',
    transcription_id: transcriptionId,
});

const marker = (
    transcriptionId: string,
    id: string,
    mainTranscriptionId: number,
    status = 'done',
): FakeAiRow => ({
    id,
    type: 'conversation-record',
    status,
    transcription_id: transcriptionId,
    user_result: { mainTranscriptionId, order: 1 },
});

const makeMarker = (initial: FakeAiRow[] = []) => {
    const store = fakeAis(initial);
    const instance = new ConversationRecordMarker(
        store.ai as never,
        new Logger('test'),
    );

    return { instance, ...store };
};

describe('ConversationRecordMarker.mark', () => {
    beforeEach(() => spyOnAnalysisLog());
    afterEach(() => jest.restoreAllMocks());

    it('создаёт запись-пометку и снимает действующий одиночный разбор ранней записи', async () => {
        const {
            instance,
            rows: stored,
            ai,
        } = makeMarker([analysis('1', '10')]);

        await instance.mark([{ row: rows[0], order: 1 }], 2, [1, 2]);

        const created = stored.filter(
            row => row.type === 'conversation-record',
        );
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({
            status: 'done',
            transcription_id: '1',
            user_result: { mainTranscriptionId: 2, order: 1 },
        });
        expect(stored.find(row => row.id === '10')?.status).toBe('superseded');
        expect(ai.update).toHaveBeenCalledWith('10', { status: 'superseded' });
    });

    it('повторный вызов с тем же составом ничего не дублирует', async () => {
        const {
            instance,
            rows: stored,
            ai,
        } = makeMarker([analysis('1', '10')]);

        await instance.mark([{ row: rows[0], order: 1 }], 2, [1, 2]);
        ai.create.mockClear();
        ai.update.mockClear();
        await instance.mark([{ row: rows[0], order: 1 }], 2, [1, 2]);

        expect(ai.create).not.toHaveBeenCalled();
        expect(ai.update).not.toHaveBeenCalled();
        expect(
            stored.filter(row => row.type === 'conversation-record'),
        ).toHaveLength(1);
    });

    it('досоздаёт то, что не успел прошлый вызов: пометка есть, а одиночный разбор ещё активен', async () => {
        const { instance, ai } = makeMarker([
            marker('1', '20', 2),
            analysis('1', '10'),
        ]);

        await instance.mark([{ row: rows[0], order: 1 }], 2, [1, 2]);

        expect(ai.create).not.toHaveBeenCalled();
        expect(ai.update).toHaveBeenCalledWith('10', { status: 'superseded' });
    });

    it('разговор вырос, главная сменилась: прежняя пометка superseded, создаётся новая', async () => {
        const { instance, rows: stored } = makeMarker([marker('1', '20', 2)]);

        await instance.mark([{ row: rows[0], order: 1 }], 3, [1, 2, 3]);

        expect(stored.find(row => row.id === '20')?.status).toBe('superseded');
        const fresh = stored.filter(
            row => row.type === 'conversation-record' && row.id !== '20',
        );
        expect(fresh).toHaveLength(1);
        expect(fresh[0].user_result).toEqual({
            mainTranscriptionId: 3,
            order: 1,
        });
    });

    it('прежняя главная становится ранней: её разбор разговора получает superseded', async () => {
        const previousMain: FakeAiRow = {
            ...analysis('2', '30'),
            user_result: { conversation: { records: [] } },
        };
        const { instance, rows: stored } = makeMarker([previousMain]);

        await instance.mark([{ row: rows[1], order: 2 }], 3, [1, 2, 3]);

        expect(stored.find(row => row.id === '30')?.status).toBe('superseded');
        expect(
            stored.find(row => row.type === 'conversation-record')?.user_result,
        ).toEqual({ mainTranscriptionId: 3, order: 2 });
    });

    it('замещённый разбор и чужие типы записей не трогаются', async () => {
        const { instance, ai } = makeMarker([
            { ...analysis('1', '10'), status: 'superseded' },
            {
                id: '11',
                type: 'call-classify',
                transcription_id: '1',
                status: 'done',
            },
        ]);

        await instance.mark([{ row: rows[0], order: 1 }], 2, [1, 2]);

        expect(ai.update).not.toHaveBeenCalled();
        expect(ai.create).toHaveBeenCalledTimes(1);
    });

    it('несколько ранних записей одним чтением хранилища', async () => {
        const { instance, ai, rows: stored } = makeMarker();

        await instance.mark(
            [
                { row: rows[0], order: 1 },
                { row: rows[1], order: 2 },
            ],
            3,
            [1, 2, 3],
        );

        expect(ai.findByTranscriptionIds).toHaveBeenCalledTimes(1);
        expect(
            stored.filter(row => row.type === 'conversation-record'),
        ).toHaveLength(2);
    });

    it('сбой на одной записи не мешает остальным; после всех ошибка пробрасывается', async () => {
        const { instance, ai, rows: stored } = makeMarker();
        ai.create.mockRejectedValueOnce(new Error('база недоступна'));

        await expect(
            instance.mark(
                [
                    { row: rows[0], order: 1 },
                    { row: rows[1], order: 2 },
                ],
                3,
                [1, 2, 3],
            ),
        ).rejects.toThrow('база недоступна');

        expect(
            stored.filter(row => row.type === 'conversation-record'),
        ).toHaveLength(1);
    });

    it('пустой список — ни одного обращения к хранилищу', async () => {
        const { instance, ai } = makeMarker();

        await instance.mark([], 3, [1, 2, 3]);

        expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
    });

    it('запись уже ранняя в другом разговоре (главная не из состава) — не перепомечается, разбор не снимается, предупреждение', async () => {
        const { warn } = spyOnAnalysisLog();
        const { instance, ai } = makeMarker([
            marker('1', '20', 7),
            analysis('1', '10'),
        ]);

        await instance.mark([{ row: rows[0], order: 1 }], 3, [1, 3]);

        expect(ai.create).not.toHaveBeenCalled();
        expect(ai.update).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            'Запись 1 не перепомечена: она уже ранняя запись разговора с главной записью 7, а не 3',
        );
    });
});

describe('ConversationRecordMarker.foreignMarksOf', () => {
    it('ранняя запись другого действующего разговора — найдена; рост своего разговора — нет', async () => {
        const { instance } = makeMarker([
            marker('1', '20', 7),
            marker('2', '21', 2 + 1),
            marker('3', '22', 9, 'superseded'),
        ]);

        await expect(instance.foreignMarksOf(rows, [1, 2, 3])).resolves.toEqual(
            [{ transcriptionId: '1', mainTranscriptionId: 7 }],
        );
    });

    it('записей нет — к хранилищу не обращается', async () => {
        const { instance, ai } = makeMarker();

        await expect(instance.foreignMarksOf([], [1])).resolves.toEqual([]);
        expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
    });
});

describe('ConversationRecordMarker.markOf', () => {
    it('действующая читаемая пометка — главная запись и номер', async () => {
        const { instance } = makeMarker([marker('1', '20', 2)]);

        await expect(instance.markOf('1')).resolves.toEqual({
            mainTranscriptionId: 2,
            order: 1,
        });
    });

    it('нет пометки, пометка замещена или нечитаема — null', async () => {
        const { instance } = makeMarker([
            marker('1', '20', 2, 'superseded'),
            {
                id: '21',
                type: 'conversation-record',
                transcription_id: '2',
                user_result: 'мусор',
            },
        ]);

        await expect(instance.markOf('1')).resolves.toBeNull();
        await expect(instance.markOf('2')).resolves.toBeNull();
        await expect(instance.markOf('3')).resolves.toBeNull();
    });
});
