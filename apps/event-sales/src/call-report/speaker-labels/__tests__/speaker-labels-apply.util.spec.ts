import {
    hasSpeakerLabels,
    renderTranscriptWithTimecodes,
    type TranscriptSegment,
} from '@lib/call-lib';
import { applySpeakerLabels } from '../speaker-labels-apply.util';
import { classificationInputOf } from '../speaker-labels-classify.util';
import { labelledRowOf } from '../speaker-labels-row.util';
import { rowWith, unlabelledSegments } from './speaker-labels.fixture';

/**
 * Подписи на сегментах, их вид в расшифровке для модели, текст для
 * классификатора и строка для путей повторного разбора.
 */
describe('applySpeakerLabels', () => {
    it('подписывает сегменты без стороны, остальные поля не трогает', () => {
        const segments = unlabelledSegments(3);

        expect(
            applySpeakerLabels(segments, ['manager', 'client', 'unknown']),
        ).toEqual([
            { ...segments[0], speaker: 'manager' },
            { ...segments[1], speaker: 'client' },
            { ...segments[2], speaker: 'unknown' },
        ]);
        // Исходный массив не меняется.
        expect(segments.every(segment => segment.speaker === 'unknown')).toBe(
            true,
        );
    });

    it('уже известную сторону не перезаписывает', () => {
        const segments: TranscriptSegment[] = [
            { startSec: 0, endSec: 2, speaker: 'client', text: 'Алло' },
            { startSec: 3, endSec: 5, speaker: 'unknown', text: 'Добрый день' },
        ];

        expect(applySpeakerLabels(segments, ['manager', 'manager'])).toEqual([
            segments[0],
            { ...segments[1], speaker: 'manager' },
        ]);
    });

    it('подписей меньше, чем сегментов — остальные unknown', () => {
        expect(
            applySpeakerLabels(unlabelledSegments(2), ['client']).map(
                segment => segment.speaker,
            ),
        ).toEqual(['client', 'unknown']);
    });

    it('размеченные сегменты печатаются для модели строками «Менеджер:» / «Клиент:»', () => {
        const labelled = applySpeakerLabels(
            [
                { startSec: 0, endSec: 3, speaker: 'unknown', text: 'Алло' },
                {
                    startSec: 4,
                    endSec: 9,
                    speaker: 'unknown',
                    text: 'Здравствуйте, компания «Апрель»',
                },
                { startSec: 70, endSec: 72, speaker: 'unknown', text: 'Шум' },
            ],
            ['client', 'manager', 'unknown'],
        );

        expect(hasSpeakerLabels(labelled)).toBe(true);
        expect(renderTranscriptWithTimecodes(labelled)).toBe(
            [
                '[00:00] Клиент: Алло',
                '[00:04] Менеджер: Здравствуйте, компания «Апрель»',
                '[01:10] Шум',
            ].join('\n'),
        );
    });
});

describe('hasSpeakerLabels', () => {
    it('нет сегментов или все unknown — подписей нет', () => {
        expect(hasSpeakerLabels(null)).toBe(false);
        expect(hasSpeakerLabels([])).toBe(false);
        expect(hasSpeakerLabels(unlabelledSegments(3))).toBe(false);
    });
});

describe('classificationInputOf', () => {
    const labelled = applySpeakerLabels(unlabelledSegments(2), [
        'manager',
        'client',
    ]);

    it('склеенный разговор — как раньше, независимо от разметки', () => {
        expect(
            classificationInputOf({
                stitched: 'СКЛЕЙКА',
                text: 'текст',
                segments: labelled,
                speakerLabelsEnabled: true,
            }),
        ).toBe('СКЛЕЙКА');
    });

    it('разметка выключена — обычный текст, даже если подписи есть', () => {
        expect(
            classificationInputOf({
                stitched: undefined,
                text: 'текст',
                segments: labelled,
                speakerLabelsEnabled: false,
            }),
        ).toBe('текст');
    });

    it('разметка включена, но подписей нет — обычный текст', () => {
        expect(
            classificationInputOf({
                stitched: undefined,
                text: 'текст',
                segments: unlabelledSegments(2),
                speakerLabelsEnabled: true,
            }),
        ).toBe('текст');
    });

    it('разметка включена и подписи есть — расшифровка с подписями', () => {
        expect(
            classificationInputOf({
                stitched: undefined,
                text: 'текст',
                segments: labelled,
                speakerLabelsEnabled: true,
            }),
        ).toBe('[00:00] Менеджер: Реплика 0\n[00:05] Клиент: Реплика 1');
    });
});

describe('labelledRowOf', () => {
    it('разметки нет — та же строка', async () => {
        const row = rowWith(unlabelledSegments(2));

        await expect(labelledRowOf(undefined, row)).resolves.toBe(row);
    });

    it('у строки нет домена — разметка не зовётся', async () => {
        const row = rowWith(unlabelledSegments(2), { domain: null });
        const labeller = { ensureSpeakerLabels: jest.fn() };

        await expect(labelledRowOf(labeller, row)).resolves.toBe(row);
        expect(labeller.ensureSpeakerLabels).not.toHaveBeenCalled();
    });

    it('разметка есть — строка из разметки по домену строки', async () => {
        const row = rowWith(unlabelledSegments(2));
        const labelledRow = rowWith(labelled2());
        const labeller = {
            ensureSpeakerLabels: jest.fn().mockResolvedValue(labelledRow),
        };

        await expect(labelledRowOf(labeller, row)).resolves.toBe(labelledRow);
        expect(labeller.ensureSpeakerLabels).toHaveBeenCalledWith(
            row,
            row.domain,
        );
    });
});

function labelled2(): TranscriptSegment[] {
    return applySpeakerLabels(unlabelledSegments(2), ['manager', 'client']);
}
