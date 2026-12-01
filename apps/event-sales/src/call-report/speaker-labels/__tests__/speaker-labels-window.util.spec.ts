import type { TranscriptSpeaker } from '@lib/call-lib';
import {
    buildSpeakerLabelWindows,
    mergeSpeakerLabels,
} from '../speaker-labels-window.util';

/** Окна разметки говорящих и сведение ответов окон в подпись на каждую строку. */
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

    describe('mergeSpeakerLabels', () => {
        const windows = buildSpeakerLabelWindows(6, 3, 1);

        it('строка берёт подпись только из своего окна, не из соседнего с контекстом', () => {
            const first = new Map<number, TranscriptSpeaker>([
                [0, 'manager'],
                [1, 'client'],
                [2, 'manager'],
                // Строка 3 — контекст первого окна: её подпись не берётся.
                [3, 'manager'],
            ]);
            const second = new Map<number, TranscriptSpeaker>([
                // Строка 2 — контекст второго окна.
                [2, 'client'],
                [3, 'client'],
                [4, 'manager'],
                [5, 'client'],
            ]);

            expect(mergeSpeakerLabels(6, windows, [first, second])).toEqual([
                'manager',
                'client',
                'manager',
                'client',
                'manager',
                'client',
            ]);
        });

        it('нет подписи в ответе или ответа окна — unknown', () => {
            const first = new Map<number, TranscriptSpeaker>([[1, 'client']]);

            expect(mergeSpeakerLabels(6, windows, [first, null])).toEqual([
                'unknown',
                'client',
                'unknown',
                'unknown',
                'unknown',
                'unknown',
            ]);
        });

        it('пустая расшифровка — пустой список', () => {
            expect(mergeSpeakerLabels(0, [], [])).toEqual([]);
        });
    });
});
