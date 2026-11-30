import {
    activeConversationMarker,
    conversationMarkedIds,
    isConversationEarlyRecord,
} from '../conversation-marker.util';
import { readConversationRecordResult } from '../conversation-record.util';

/**
 * Пометка ранней записи среди записей `ais`: действующая и читаемая пометка
 * делает запись ранней; снятая (`superseded`), нечитаемая и записи других
 * типов — нет.
 */

const MARK = { mainTranscriptionId: 7, order: 1 };

const marker = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    type: 'conversation-record',
    status: 'done',
    transcription_id: '5',
    user_result: MARK,
    ...over,
});

const analysis = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    type: 'agent-analysis',
    status: 'superseded',
    transcription_id: '5',
    user_result: { callType: 'cold' },
    ...over,
});

describe('activeConversationMarker / isConversationEarlyRecord', () => {
    it('действующая пометка читается: у какой записи разбор и каким по счёту идёт эта', () => {
        const records = [analysis('1'), marker('2')];

        expect(activeConversationMarker(records)).toEqual(MARK);
        expect(isConversationEarlyRecord(records)).toBe(true);
    });

    it('без пометки (только разборы) запись не ранняя', () => {
        const records = [analysis('1', { status: 'done' })];

        expect(activeConversationMarker(records)).toBeNull();
        expect(isConversationEarlyRecord(records)).toBe(false);
        expect(isConversationEarlyRecord([])).toBe(false);
    });

    it('снятая пометка (superseded) не считается', () => {
        expect(
            isConversationEarlyRecord([marker('2', { status: 'superseded' })]),
        ).toBe(false);
    });

    it('при нескольких пометках действует последняя из неснятых', () => {
        const records = [
            marker('2', { user_result: { mainTranscriptionId: 6, order: 1 } }),
            marker('3', { user_result: { mainTranscriptionId: 7, order: 1 } }),
            marker('4', {
                status: 'superseded',
                user_result: { mainTranscriptionId: 8, order: 1 },
            }),
        ];

        expect(activeConversationMarker(records)).toEqual({
            mainTranscriptionId: 7,
            order: 1,
        });
    });

    it('нечитаемое содержимое пометки — запись не ранняя', () => {
        for (const user_result of [null, 'x', { order: 1 }, []]) {
            expect(
                isConversationEarlyRecord([marker('2', { user_result })]),
            ).toBe(false);
        }
    });
});

describe('conversationMarkedIds', () => {
    it('номера расшифровок с действующей читаемой пометкой, остальные не входят', () => {
        const records = [
            marker('1', { transcription_id: '5' }),
            marker('2', { transcription_id: '6', status: 'superseded' }),
            marker('3', { transcription_id: '7', user_result: 'мусор' }),
            analysis('4', { transcription_id: '8', status: 'done' }),
            marker('5', { transcription_id: '9' }),
        ];

        expect([...conversationMarkedIds(records)].sort()).toEqual(['5', '9']);
    });

    it('записей нет — пусто', () => {
        expect(conversationMarkedIds([]).size).toBe(0);
    });
});

describe('признак «в карточку уже записано» в пометке', () => {
    it('cardNoted читается, когда он true, иначе поля нет', () => {
        expect(
            readConversationRecordResult({ ...MARK, cardNoted: true }),
        ).toEqual({
            ...MARK,
            cardNoted: true,
        });
        expect(
            readConversationRecordResult({ ...MARK, cardNoted: false }),
        ).toEqual(MARK);
        expect(
            readConversationRecordResult({ ...MARK, cardNoted: 'да' }),
        ).toEqual(MARK);
    });
});
