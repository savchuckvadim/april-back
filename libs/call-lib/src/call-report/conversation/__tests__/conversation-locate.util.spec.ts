import type { ConversationRecordPlacement } from '../conversation.types';
import {
    locateConversationSecond,
    stitchConversation,
} from '../conversation-stitch.util';
import { at, seg, source } from './conversation.fixture';

/** Две записи: первая [0; 310), вторая [310; 430). */
const placements = (): ConversationRecordPlacement[] =>
    stitchConversation([
        source(11, {
            startedAt: at(0),
            durationSec: 310,
            segments: [seg(0, 310, 'unknown', 'первая')],
        }),
        source(12, {
            startedAt: at(550),
            durationSec: 120,
            segments: [seg(0, 120, 'unknown', 'вторая')],
        }),
    ]).records;

describe('locateConversationSecond', () => {
    it('секунда в первой записи — та же секунда внутри неё', () => {
        expect(locateConversationSecond(placements(), 0)).toEqual({
            order: 1,
            transcriptionId: 11,
            secInRecord: 0,
        });
        expect(locateConversationSecond(placements(), 125.5)).toEqual({
            order: 1,
            transcriptionId: 11,
            secInRecord: 125.5,
        });
        expect(locateConversationSecond(placements(), 309.99)?.order).toBe(1);
    });

    it('граница: секунда ровно на начале второй записи — вторая, секунда 0', () => {
        expect(locateConversationSecond(placements(), 310)).toEqual({
            order: 2,
            transcriptionId: 12,
            secInRecord: 0,
        });
    });

    it('секунда во второй записи — вычитается начало второй', () => {
        expect(locateConversationSecond(placements(), 400)).toEqual({
            order: 2,
            transcriptionId: 12,
            secInRecord: 90,
        });
    });

    it('за концом последней записи — последняя запись', () => {
        expect(locateConversationSecond(placements(), 430)).toEqual({
            order: 2,
            transcriptionId: 12,
            secInRecord: 120,
        });
        expect(locateConversationSecond(placements(), 1000)).toEqual({
            order: 2,
            transcriptionId: 12,
            secInRecord: 690,
        });
    });

    it('отрицательная секунда, не число и бесконечность — null', () => {
        expect(locateConversationSecond(placements(), -1)).toBeNull();
        expect(locateConversationSecond(placements(), Number.NaN)).toBeNull();
        expect(
            locateConversationSecond(placements(), Number.POSITIVE_INFINITY),
        ).toBeNull();
        expect(
            locateConversationSecond(placements(), '10' as unknown as number),
        ).toBeNull();
        expect(
            locateConversationSecond(placements(), null as unknown as number),
        ).toBeNull();
    });

    it('пустой список — null', () => {
        expect(locateConversationSecond([], 5)).toBeNull();
    });

    it('запись нулевой длины не перехватывает секунду у следующей', () => {
        const records: ConversationRecordPlacement[] = [
            {
                order: 1,
                transcriptionId: 1,
                activityId: null,
                offsetSec: 0,
                durationSec: 0,
                gapSec: null,
            },
            {
                order: 2,
                transcriptionId: 2,
                activityId: null,
                offsetSec: 0,
                durationSec: 50,
                gapSec: 10,
            },
        ];

        expect(locateConversationSecond(records, 20)).toEqual({
            order: 2,
            transcriptionId: 2,
            secInRecord: 20,
        });
    });

    it('порядок элементов в списке не важен', () => {
        const reversed = [...placements()].reverse();

        expect(locateConversationSecond(reversed, 400)?.order).toBe(2);
        expect(locateConversationSecond(reversed, 10)?.order).toBe(1);
    });
});
