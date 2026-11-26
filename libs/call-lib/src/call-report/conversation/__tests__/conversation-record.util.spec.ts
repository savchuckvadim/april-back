import {
    readConversationBlock,
    readConversationRecordResult,
} from '../conversation-record.util';

const placement = (order: number, over: Record<string, unknown> = {}) => ({
    order,
    transcriptionId: 100 + order,
    activityId: `act-${order}`,
    offsetSec: (order - 1) * 300,
    durationSec: 300,
    gapSec: order === 1 ? null : 90,
    ...over,
});

const userResult = (records: unknown) => ({
    verdict: 'прочее поле разбора',
    conversation: { records },
});

describe('readConversationBlock', () => {
    it('корректный блок: записи по порядку со всеми полями', () => {
        const block = readConversationBlock(
            userResult([placement(1), placement(2), placement(3)]),
        );

        expect(block).toEqual({
            records: [placement(1), placement(2), placement(3)],
        });
    });

    it('записи в обратном порядке сортируются по order', () => {
        const block = readConversationBlock(
            userResult([placement(3), placement(1), placement(2)]),
        );

        expect(block?.records.map(r => r.order)).toEqual([1, 2, 3]);
    });

    it('activityId — строка или null, gapSec — число или null', () => {
        const block = readConversationBlock(
            userResult([
                placement(1, { activityId: null, gapSec: null }),
                placement(2, { activityId: 'x', gapSec: 0 }),
            ]),
        );

        expect(block?.records[0]).toMatchObject({
            activityId: null,
            gapSec: null,
        });
        expect(block?.records[1]).toMatchObject({ activityId: 'x', gapSec: 0 });
    });

    it('мусорные элементы отбрасываются, остальные остаются', () => {
        const block = readConversationBlock(
            userResult([
                placement(1),
                null,
                'строка',
                42,
                [],
                placement(2, { transcriptionId: '102' }),
                placement(3, { order: Number.NaN }),
                placement(4, { offsetSec: undefined }),
                placement(5, { durationSec: null }),
                placement(6, { activityId: 7 }),
                placement(7, { gapSec: '90' }),
                placement(8, { gapSec: undefined }),
                placement(9),
            ]),
        );

        expect(block?.records.map(r => r.order)).toEqual([1, 9]);
    });

    it('лишние поля элемента не попадают в результат', () => {
        const block = readConversationBlock(
            userResult([placement(1, { extra: 'x' }), placement(2)]),
        );

        expect(block?.records[0]).toEqual(placement(1));
    });

    it('меньше двух корректных записей — null', () => {
        expect(readConversationBlock(userResult([placement(1)]))).toBeNull();
        expect(readConversationBlock(userResult([]))).toBeNull();
        expect(
            readConversationBlock(userResult([placement(1), { order: 2 }])),
        ).toBeNull();
    });

    it('не объект или иная форма — null, без исключений', () => {
        for (const value of [
            null,
            undefined,
            42,
            'строка',
            true,
            [],
            {},
            { conversation: null },
            { conversation: 'x' },
            { conversation: [] },
            { conversation: {} },
            { conversation: { records: 'x' } },
            { conversation: { records: { 0: placement(1) } } },
        ]) {
            expect(readConversationBlock(value)).toBeNull();
        }
    });
});

describe('readConversationRecordResult', () => {
    it('корректная пометка', () => {
        expect(
            readConversationRecordResult({ mainTranscriptionId: 55, order: 2 }),
        ).toEqual({ mainTranscriptionId: 55, order: 2 });
    });

    it('лишние поля отбрасываются', () => {
        expect(
            readConversationRecordResult({
                mainTranscriptionId: 55,
                order: 1,
                note: 'x',
            }),
        ).toEqual({ mainTranscriptionId: 55, order: 1 });
    });

    it('не числа или нет поля — null', () => {
        for (const value of [
            { mainTranscriptionId: '55', order: 2 },
            { mainTranscriptionId: 55, order: '2' },
            { mainTranscriptionId: 55 },
            { order: 2 },
            { mainTranscriptionId: Number.NaN, order: 2 },
            { mainTranscriptionId: 55, order: Number.POSITIVE_INFINITY },
        ]) {
            expect(readConversationRecordResult(value)).toBeNull();
        }
    });

    it('не объект — null, без исключений', () => {
        for (const value of [null, undefined, 7, 'x', true, []]) {
            expect(readConversationRecordResult(value)).toBeNull();
        }
    });
});
