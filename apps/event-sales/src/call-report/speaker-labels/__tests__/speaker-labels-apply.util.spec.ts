import {
    hasSpeakerLabels,
    renderTranscriptWithTimecodes,
    type TranscriptSegment,
} from '@lib/call-lib';
import { applySpeakerLabels } from '../speaker-labels-apply.util';
import {
    consistentSpeakerLabels,
    preparedRowOf,
    withoutSpeakerLabels,
} from '../speaker-labels-row.util';
import {
    DOMAIN,
    LABELS_ON,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Подписи на сегментах, их вид в расшифровке для модели и строка для путей
 * разбора: без подписей при выключенной настройке, по режиму — с ними.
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

describe('withoutSpeakerLabels', () => {
    it('сохранённые подписи снимаются для рендера, строка в базе не меняется', () => {
        const row = rowWith(labelledSegments(2));

        const plain = withoutSpeakerLabels(row);

        expect(plain.segments?.map(segment => segment.speaker)).toEqual([
            'unknown',
            'unknown',
        ]);
        expect(renderTranscriptWithTimecodes(plain.segments ?? [])).not.toMatch(
            /Менеджер|Клиент/,
        );
        expect(row.segments?.[0].speaker).toBe('manager');
    });

    it('подписей нет или сегментов нет — та же строка (тот же объект)', () => {
        const unlabelled = rowWith(unlabelledSegments(2));
        const empty = rowWith(null);

        expect(withoutSpeakerLabels(unlabelled)).toBe(unlabelled);
        expect(withoutSpeakerLabels(empty)).toBe(empty);
    });
});

describe('consistentSpeakerLabels (R2)', () => {
    const labelled = rowWith(labelledSegments(2), { id: '1' });
    const plain = rowWith(unlabelledSegments(2), { id: '2' });
    const empty = rowWith(null, { id: '3' });

    it('подписи у всех записей с сегментами (запись без сегментов не в счёт) — как есть', () => {
        const rows = [labelled, { ...labelled, id: '4' }, empty];

        expect(consistentSpeakerLabels(rows)).toEqual(rows);
    });

    it('подписей нет ни у одной — те же записи', () => {
        const result = consistentSpeakerLabels([plain, empty]);

        expect(result[0]).toBe(plain);
        expect(result[1]).toBe(empty);
    });

    it('хоть одна запись с сегментами без подписей — подписи сняты у всех', () => {
        const result = consistentSpeakerLabels([labelled, plain]);

        expect(result.every(row => !hasSpeakerLabels(row.segments))).toBe(true);
    });
});

describe('preparedRowOf', () => {
    it('разметки нет — та же строка, без ответов модели', async () => {
        const row = rowWith(unlabelledSegments(2));

        await expect(preparedRowOf(undefined, row, 'persist')).resolves.toEqual(
            { row, completions: [] },
        );
    });

    it('у строки нет домена — разметка не зовётся', async () => {
        const row = rowWith(unlabelledSegments(2), { domain: null });
        const labeller = { prepareRow: jest.fn() };

        const prepared = await preparedRowOf(labeller, row, 'persist');

        expect(prepared.row).toBe(row);
        expect(labeller.prepareRow).not.toHaveBeenCalled();
    });

    it('разметка есть — её ответ, по домену строки (или заданному), режиму и настройкам вызывающего', async () => {
        const row = rowWith(unlabelledSegments(2));
        const answer = { row: rowWith(labelledSegments(2)), completions: [] };
        const labeller = { prepareRow: jest.fn().mockResolvedValue(answer) };

        await expect(preparedRowOf(labeller, row, 'memory')).resolves.toBe(
            answer,
        );
        await preparedRowOf(
            labeller,
            row,
            'stored',
            LABELS_ON,
            'other.bitrix24.ru',
        );

        expect(labeller.prepareRow).toHaveBeenNthCalledWith(
            1,
            row,
            DOMAIN,
            'memory',
            undefined,
        );
        expect(labeller.prepareRow).toHaveBeenNthCalledWith(
            2,
            row,
            'other.bitrix24.ru',
            'stored',
            LABELS_ON,
        );
    });
});
