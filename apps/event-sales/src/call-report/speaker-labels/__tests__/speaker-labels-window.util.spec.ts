import type { TranscriptSpeaker } from '@lib/call-lib';
import {
    buildSpeakerLabelWindows,
    requiredAnswers,
    windowLabels,
} from '../speaker-labels-window.util';

/** Окна разметки говорящих, доля обязательных ответов и подписи строк окна. */
describe('speaker-labels-window.util', () => {
    describe('buildSpeakerLabelWindows', () => {
        it('пустая расшифровка или нулевой размер окна — окон нет', () => {
            expect(buildSpeakerLabelWindows(0, 150, 5)).toEqual([]);
            expect(buildSpeakerLabelWindows(10, 0, 5)).toEqual([]);
        });

        it('короткая расшифровка — одно окно без контекста', () => {
            expect(buildSpeakerLabelWindows(40, 150, 5)).toEqual([
                { contextFrom: 0, from: 0, to: 40, contextTo: 40 },
            ]);
        });

        it('длинная — окна подряд, контекст с обеих сторон, у краёв — сколько есть', () => {
            expect(buildSpeakerLabelWindows(320, 150, 5)).toEqual([
                { contextFrom: 0, from: 0, to: 150, contextTo: 155 },
                { contextFrom: 145, from: 150, to: 300, contextTo: 305 },
                { contextFrom: 295, from: 300, to: 320, contextTo: 320 },
            ]);
        });

        it('размечаемые строки окон покрывают расшифровку ровно один раз', () => {
            const windows = buildSpeakerLabelWindows(301, 150, 5);
            const covered = windows.flatMap(window =>
                Array.from(
                    { length: window.to - window.from },
                    (_, offset) => window.from + offset,
                ),
            );

            expect(covered).toEqual(
                Array.from({ length: 301 }, (_, index) => index),
            );
        });
    });

    it('requiredAnswers — доля строк окна вверх до целого', () => {
        const [window] = buildSpeakerLabelWindows(150, 150, 5);
        const [small] = buildSpeakerLabelWindows(7, 150, 5);

        expect(requiredAnswers(window, 0.9)).toBe(135);
        expect(requiredAnswers(small, 0.9)).toBe(7);
    });

    it('windowLabels — подписи строк окна по порядку, без ответа — unknown', () => {
        const [, second] = buildSpeakerLabelWindows(6, 3, 1);
        const answered = new Map<number, TranscriptSpeaker>([
            [3, 'manager'],
            [5, 'client'],
        ]);

        expect(windowLabels(second, answered)).toEqual([
            'manager',
            'unknown',
            'client',
        ]);
    });
});
