import { emptyDurationBreakdown } from '../call-catch-up.types';
import {
    addToDurationBreakdown,
    durationBucketOf,
} from '../call-duration-breakdown.util';

describe('раскладка звонков по длительности', () => {
    it('до 3 минут, 3–10, 10–25, от 25 — граница включается в бóльшую группу', () => {
        expect(durationBucketOf(0)).toBe('upTo3Min');
        expect(durationBucketOf(179)).toBe('upTo3Min');
        expect(durationBucketOf(180)).toBe('from3to10Min');
        expect(durationBucketOf(599)).toBe('from3to10Min');
        expect(durationBucketOf(600)).toBe('from10to25Min');
        expect(durationBucketOf(1499)).toBe('from10to25Min');
        expect(durationBucketOf(1500)).toBe('from25Min');
        expect(durationBucketOf(2280)).toBe('from25Min');
    });

    it('нет длительности или не число — самая короткая группа', () => {
        expect(durationBucketOf(undefined)).toBe('upTo3Min');
        expect(durationBucketOf(Number.NaN)).toBe('upTo3Min');
    });

    it('addToDurationBreakdown учитывает звонок на месте', () => {
        const breakdown = emptyDurationBreakdown();
        for (const sec of [60, 100, 300, 700, 1800, 1900]) {
            addToDurationBreakdown(breakdown, sec);
        }
        expect(breakdown).toEqual({
            upTo3Min: 2,
            from3to10Min: 1,
            from10to25Min: 1,
            from25Min: 2,
        });
    });
});
