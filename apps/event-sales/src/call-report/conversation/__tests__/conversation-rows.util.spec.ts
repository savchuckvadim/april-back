import {
    planConversationChain,
    type ConversationCandidate,
} from '../conversation-chain.util';
import {
    conversationChainOptionsOf,
    conversationKeyOf,
    isUsableRow,
    searchRangeOf,
    toChainCandidates,
    usableRowsAround,
} from '../conversation-rows.util';
import { CONVERSATION_CANDIDATE_RADIUS_MS } from '../conversation-service.const';
import {
    T0,
    at,
    chainRows,
    makeRow,
    segmentsOf,
} from './conversation-source.fixture';

/**
 * Работа со строками при сборке разговора: чем искать соседей, в каком
 * отрезке времени, какие записи цепочки годятся.
 */

describe('isUsableRow', () => {
    it('запись с текстом годится', () => {
        expect(isUsableRow(makeRow(1))).toBe(true);
    });

    it('запись без текста, но с сегментами годится', () => {
        expect(
            isUsableRow(
                makeRow(1, { text: '', segments: segmentsOf('Здравствуйте') }),
            ),
        ).toBe(true);
    });

    it('нет строки, пустой текст, пробелы и null — не годится', () => {
        expect(isUsableRow(null)).toBe(false);
        expect(isUsableRow(makeRow(1, { text: '' }))).toBe(false);
        expect(isUsableRow(makeRow(1, { text: '  \n ' }))).toBe(false);
        expect(isUsableRow(makeRow(1, { text: null }))).toBe(false);
    });
});

describe('conversationKeyOf', () => {
    it('менеджер, тип и номер сущности CRM', () => {
        expect(conversationKeyOf(makeRow(1))).toEqual({
            userId: '17',
            entityType: 'deal',
            entityId: '9001',
        });
    });

    it.each([
        ['менеджера', { userId: null }],
        ['типа сущности', { entityType: null }],
        ['номера сущности', { entityId: null }],
        ['менеджера (пробелы)', { userId: '  ' }],
        ['номера сущности (пустая строка)', { entityId: '' }],
    ])('нет %s — null', (_title, over) => {
        expect(conversationKeyOf(makeRow(1, over))).toBeNull();
    });
});

describe('searchRangeOf', () => {
    it('время звонка ± 12 часов', () => {
        const range = searchRangeOf(T0);

        expect(CONVERSATION_CANDIDATE_RADIUS_MS).toBe(12 * 60 * 60 * 1000);
        expect(range).toEqual({
            from: new Date('2026-11-19T22:00:00.000Z'),
            to: new Date('2026-11-20T22:00:00.000Z'),
        });
    });

    it('времени нет или оно битое — null', () => {
        expect(searchRangeOf(null)).toBeNull();
        expect(searchRangeOf(new Date('не дата'))).toBeNull();
    });
});

describe('usableRowsAround', () => {
    const rows = chainRows(5);

    it('все годятся — вся цепочка, якорь на своём месте', () => {
        const result = usableRowsAround(rows, 2);

        expect(result?.rows.map(row => row.id)).toEqual([
            '1',
            '2',
            '3',
            '4',
            '5',
        ]);
        expect(result?.anchorIndex).toBe(2);
    });

    it('цепочка рвётся на первой негодной записи в каждую сторону', () => {
        const withGaps = [
            rows[0],
            null,
            rows[2],
            rows[3],
            makeRow(5, { text: '' }),
        ];

        const result = usableRowsAround(withGaps, 2);

        expect(result?.rows.map(row => row.id)).toEqual(['3', '4']);
        expect(result?.anchorIndex).toBe(0);
    });

    it('негодный якорь — null', () => {
        expect(usableRowsAround([rows[0], null, rows[2]], 1)).toBeNull();
        expect(
            usableRowsAround([rows[0], makeRow(2, { text: '' })], 1),
        ).toBeNull();
    });

    it('якоря нет в списке — null', () => {
        expect(usableRowsAround(rows, -1)).toBeNull();
        expect(usableRowsAround(rows, 99)).toBeNull();
    });
});

describe('toChainCandidates и предел цепочки', () => {
    const options = conversationChainOptionsOf(
        { windowSec: 1800, otherEntityWindowSec: 600 },
        'entity',
    );
    const overlongLength = (
        anchorId: number,
        candidates: readonly ConversationCandidate[],
    ): number | null =>
        planConversationChain(anchorId, candidates, options).overlongLength;
    const stored = (count: number) =>
        toChainCandidates(
            chainRows(count).map(row => ({
                id: Number(row.id),
                activityId: row.activityId,
                callStartedAt: row.callStartedAt,
                durationSec: 60,
                entityType: row.entityType,
                entityId: row.entityId,
                entityName: null,
            })),
        );

    it('кандидаты хранилища → кандидаты цепочки с сущностью CRM одной строкой', () => {
        expect(
            toChainCandidates([
                {
                    id: 4,
                    activityId: 'a',
                    callStartedAt: at(5),
                    durationSec: 9,
                    entityType: 'deal',
                    entityId: '9001',
                    entityName: null,
                },
                {
                    id: 5,
                    activityId: null,
                    callStartedAt: null,
                    durationSec: null,
                    entityType: 'contact',
                    entityId: '55',
                    entityName: 'Иванов',
                },
            ]),
        ).toEqual([
            {
                transcriptionId: 4,
                startedAt: at(5),
                durationSec: 9,
                entity: 'deal:9001',
            },
            {
                transcriptionId: 5,
                startedAt: null,
                durationSec: null,
                entity: 'contact:55',
            },
        ]);
    });

    it('кандидат без сущности CRM в цепочку не берётся', () => {
        const base = {
            activityId: null,
            callStartedAt: at(5),
            durationSec: 9,
            entityName: null,
        };

        expect(
            toChainCandidates([
                { ...base, id: 1, entityType: null, entityId: '9001' },
                { ...base, id: 2, entityType: 'deal', entityId: null },
                { ...base, id: 3, entityType: 'deal', entityId: ' ' },
                { ...base, id: 4, entityType: 'deal', entityId: '9001' },
            ]).map(candidate => candidate.transcriptionId),
        ).toEqual([4]);
    });

    it('записей подряд больше предела — сколько их, если не ограничивать', () => {
        expect(overlongLength(1, stored(6))).toBe(6);
        expect(overlongLength(3, stored(8))).toBe(8);
    });

    it('не больше предела или якоря нет — null', () => {
        expect(overlongLength(1, stored(5))).toBeNull();
        expect(overlongLength(1, stored(2))).toBeNull();
        expect(overlongLength(99, stored(6))).toBeNull();
    });
});
