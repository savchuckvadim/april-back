import {
    SPEAKER_LABELS_MAX_DEADLINE_MS,
    SPEAKER_LABELS_MAX_REQUESTS,
    SPEAKER_LABELS_MAX_WINDOWS,
} from '../speaker-labels.const';
import {
    DEFAULT_SPEAKER_LABELS_BUDGET,
    speakerLabelsLimitsFor,
} from '../speaker-labels-limits.util';

/**
 * Пределы прохода по числу окон: срок — 120 с на окно (общий на все окна),
 * запросы — окна + повторы (по повтору на окно, не больше 4); выше
 * SPEAKER_LABELS_MAX_WINDOWS окон — верхний предел.
 */
describe('speakerLabelsLimitsFor', () => {
    it('верхние пределы: 8 окон, 12 запросов, 16 минут', () => {
        expect(SPEAKER_LABELS_MAX_WINDOWS).toBe(8);
        expect(SPEAKER_LABELS_MAX_REQUESTS).toBe(12);
        expect(SPEAKER_LABELS_MAX_DEADLINE_MS).toBe(960_000);
    });

    it.each([
        // Одно окно — ровно как раньше: 120 с, первая попытка и повтор.
        [1, 2, 120_000],
        [3, 6, 360_000],
        [5, 9, 600_000],
        [8, 12, 960_000],
        // Выше предела — верхний предел (такой проход и не начинается).
        [9, SPEAKER_LABELS_MAX_REQUESTS, SPEAKER_LABELS_MAX_DEADLINE_MS],
        [40, SPEAKER_LABELS_MAX_REQUESTS, SPEAKER_LABELS_MAX_DEADLINE_MS],
    ])(
        'окон %i — запросов %i, срок %i мс',
        (windows, maxRequests, deadline) => {
            expect(speakerLabelsLimitsFor(windows)).toEqual({
                maxRequests,
                deadlineMs: deadline,
            });
        },
    );

    it('окон нет — ни запросов, ни срока', () => {
        expect(speakerLabelsLimitsFor(0)).toEqual({
            maxRequests: 0,
            deadlineMs: 0,
        });
    });

    it('запас запросов не меньше прежнего общего предела в 8 (до 4 окон — повтор каждого окна)', () => {
        for (
            let windows = 1;
            windows <= SPEAKER_LABELS_MAX_WINDOWS;
            windows++
        ) {
            const before = Math.min(windows * 2, 8);

            expect(
                speakerLabelsLimitsFor(windows).maxRequests,
            ).toBeGreaterThanOrEqual(before);
        }
    });

    it('свои правила — по ним и считается', () => {
        expect(
            speakerLabelsLimitsFor(3, {
                ...DEFAULT_SPEAKER_LABELS_BUDGET,
                windowDeadlineMs: 1_000,
                retryReserve: 1,
            }),
        ).toEqual({ maxRequests: 4, deadlineMs: 3_000 });
    });
});
