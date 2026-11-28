import { CALL_CLASSIFY_TYPE } from '../../ai/ai-record-types.const';
import {
    conversationTotalDurationSec,
    earlyRecordOf,
    filterEarlyRecords,
    readEarlyMark,
    readLiteConversation,
} from '../lib/analytics-lite-conversation.mapper';
import type { AnalyticsEarlyRecord } from '../types/analytics-lite.types';
import {
    CONVERSATION_QUERY,
    aiRecord,
    earlyMarker,
    mainAnalysis,
    placement,
} from './analytics-conversation.fixture';

const BASE = {
    transcriptionId: '1',
    managerId: '7',
    callStartedAt: new Date('2026-11-10T10:00:00Z'),
    durationSec: 720,
};

describe('readEarlyMark', () => {
    it('читает действующую пометку ранней записи', () => {
        expect(readEarlyMark([earlyMarker('1', 2, 1)])).toEqual({
            mainTranscriptionId: 2,
            order: 1,
        });
    });

    it('нет пометки — null', () => {
        expect(readEarlyMark([])).toBeNull();
        expect(
            readEarlyMark([
                aiRecord('1', CALL_CLASSIFY_TYPE, { callType: 'x' }),
            ]),
        ).toBeNull();
    });

    it('замещённая пометка не в счёт, берётся действующая с наибольшим id', () => {
        const records = [
            earlyMarker('1', 2, 1, { id: '10', status: 'superseded' }),
            earlyMarker('1', 3, 1, { id: '11' }),
        ];
        expect(readEarlyMark(records)).toEqual({
            mainTranscriptionId: 3,
            order: 1,
        });
        expect(
            readEarlyMark([
                earlyMarker('1', 2, 1, { id: '10', status: 'superseded' }),
            ]),
        ).toBeNull();
    });

    it('нечитаемая пометка — null, а не исключение', () => {
        const broken = (userResult: unknown) =>
            readEarlyMark([
                aiRecord('1', 'conversation-record', userResult, { id: '5' }),
            ]);
        expect(broken(null)).toBeNull();
        expect(broken('мусор')).toBeNull();
        expect(broken({ mainTranscriptionId: 'x', order: 1 })).toBeNull();
        expect(broken({ mainTranscriptionId: 2 })).toBeNull();
    });
});

describe('conversationTotalDurationSec', () => {
    it('сумма длительностей записей', () => {
        expect(
            conversationTotalDurationSec({
                records: [placement(1, 1, 720), placement(2, 2, 120)],
            }),
        ).toBe(840);
    });

    it('отрицательная длительность считается нулём; нет суммы — null', () => {
        expect(
            conversationTotalDurationSec({
                records: [placement(1, 1, -50), placement(2, 2, 120)],
            }),
        ).toBe(120);
        expect(
            conversationTotalDurationSec({
                records: [placement(1, 1, 0), placement(2, 2, -5)],
            }),
        ).toBeNull();
    });
});

describe('readLiteConversation', () => {
    const analysisOf = (records: unknown) => ({
        callType: 'presentation',
        conversation: { records },
    });

    it('главная запись: число записей, длительность главной и всего разговора', () => {
        const view = readLiteConversation(
            mainAnalysis([placement(1, 1, 720), placement(2, 2, 120, 750)]),
            120,
        );
        expect(view).toEqual({
            conversation: { records: 2, ownDurationSec: 120 },
            durationSec: 840,
        });
    });

    it('длительность главной неизвестна — ownDurationSec null, разговор на месте', () => {
        const view = readLiteConversation(
            mainAnalysis([placement(1, 1, 60), placement(2, 2, 30)]),
            null,
        );
        expect(view?.conversation).toEqual({
            records: 2,
            ownDurationSec: null,
        });
        expect(view?.durationSec).toBe(90);
    });

    it('нет разбора, нет блока, меньше двух записей, мусор — null', () => {
        expect(readLiteConversation(null, 100)).toBeNull();
        expect(readLiteConversation({ callType: 'x' }, 100)).toBeNull();
        expect(
            readLiteConversation(analysisOf([placement(1, 1, 100)]), 100),
        ).toBeNull();
        expect(readLiteConversation(analysisOf('мусор'), 100)).toBeNull();
        expect(readLiteConversation(analysisOf([null, 5, {}]), 100)).toBeNull();
    });

    it('сумма длительностей не положительна — обычный звонок', () => {
        expect(
            readLiteConversation(
                analysisOf([placement(1, 1, 0), placement(2, 2, 0)]),
                0,
            ),
        ).toBeNull();
    });
});

describe('earlyRecordOf', () => {
    it('ранняя запись: свой тип из классификатора, номер главной строкой и порядок', () => {
        expect(
            earlyRecordOf(BASE, [earlyMarker('1', 2, 1)], 'presentation'),
        ).toEqual({
            transcriptionId: '1',
            managerId: '7',
            callStartedAt: BASE.callStartedAt,
            durationSec: 720,
            callType: 'presentation',
            mainTranscriptionId: '2',
            order: 1,
        });
    });

    it('тип классификатора не определён — null', () => {
        expect(
            earlyRecordOf(BASE, [earlyMarker('1', 2, 1)], null)?.callType,
        ).toBeNull();
    });

    it('нет пометки — не ранняя запись', () => {
        expect(earlyRecordOf(BASE, [], 'cold')).toBeNull();
    });

    it('замещённая пометка не делает запись ранней', () => {
        expect(
            earlyRecordOf(
                BASE,
                [earlyMarker('1', 2, 1, { status: 'superseded' })],
                null,
            ),
        ).toBeNull();
    });

    it('пометка на саму запись — порча данных: запись остаётся звонком', () => {
        expect(earlyRecordOf(BASE, [earlyMarker('1', 1, 1)], null)).toBeNull();
    });
});

describe('filterEarlyRecords', () => {
    const early = (
        transcriptionId: string,
        managerId: string | null,
    ): AnalyticsEarlyRecord => ({
        ...BASE,
        transcriptionId,
        managerId,
        callType: 'cold',
        mainTranscriptionId: '99',
        order: 1,
    });
    const records = [early('1', '7'), early('2', '12'), early('3', null)];
    const ids = (list: AnalyticsEarlyRecord[]) =>
        list.map(record => record.transcriptionId);

    it('без фильтра по менеджеру остаются все', () => {
        expect(ids(filterEarlyRecords(records, CONVERSATION_QUERY))).toEqual([
            '1',
            '2',
            '3',
        ]);
    });

    it('managerId и managerIds складываются; запись без менеджера отпадает', () => {
        expect(
            ids(
                filterEarlyRecords(records, {
                    ...CONVERSATION_QUERY,
                    managerId: '7',
                    managerIds: ['12'],
                }),
            ),
        ).toEqual(['1', '2']);
    });

    it('пустой список менеджеров — «никто»', () => {
        expect(
            filterEarlyRecords(records, {
                ...CONVERSATION_QUERY,
                managerIds: [],
            }),
        ).toEqual([]);
    });

    it('длительность и тип звонка к ранним записям не применяются', () => {
        expect(
            ids(
                filterEarlyRecords(records, {
                    ...CONVERSATION_QUERY,
                    minDurationSec: 99999,
                    callType: 'presentation',
                }),
            ),
        ).toEqual(['1', '2', '3']);
    });
});
