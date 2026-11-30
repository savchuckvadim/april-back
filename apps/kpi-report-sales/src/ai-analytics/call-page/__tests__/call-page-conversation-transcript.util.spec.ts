import type { ConversationRecordPlacement } from '@lib/call-lib';
import { CallPageHighlightCollector } from '../call-page-highlight.collector';
import type { CallPageConversationRecord } from '../call-page-conversation.types';
import {
    buildConversationTranscript,
    withHighlightPlaces,
} from '../call-page-conversation-transcript.util';
import type { CallPageSegmentView } from '../call-page.types';
import type { CallPageHighlightDto } from '../dto/call-page-parts.dto';
import { segmentOf } from './call-page-conversation.fixture';

const placement = (
    order: number,
    offsetSec: number,
    durationSec: number,
): ConversationRecordPlacement => ({
    order,
    transcriptionId: 40 + order,
    activityId: String(700 + order),
    offsetSec,
    durationSec,
    gapSec: order === 1 ? null : 30,
});

const recordOf = (
    order: number,
    offsetSec: number,
    durationSec: number,
    segments: CallPageConversationRecord['segments'],
): CallPageConversationRecord => ({
    placement: placement(order, offsetSec, durationSec),
    startedAt: null,
    hasAudio: true,
    segments,
});

/** Две записи: первая 0–100 с, вторая сразу за ней (сегменты уже на общей оси). */
const RECORDS: CallPageConversationRecord[] = [
    recordOf(1, 0, 100, [
        segmentOf(0, 6, 'manager', 'Добрый день, компания Гарант.'),
        segmentOf(90, 99, 'client', 'Алло, вы меня слышите, связь пропала.'),
    ]),
    recordOf(2, 100, 60, [
        segmentOf(
            100.25,
            108,
            'manager',
            'Продолжим про скидку десять процентов.',
        ),
        segmentOf(110, 120, 'client', 'Хорошо, пришлите предложение на почту.'),
    ]),
];

const highlightOf = (
    fields: Partial<CallPageHighlightDto>,
): CallPageHighlightDto => ({
    id: 'objection-1',
    kind: 'objection',
    kindTitle: 'Возражения',
    label: 'Цена',
    tone: 'bad',
    quote: null,
    note: null,
    segmentIndexes: [],
    startSec: null,
    ...fields,
});

describe('buildConversationTranscript', () => {
    it('реплики записей идут подряд с общей нумерацией, номером записи и секундой внутри', () => {
        const transcript = buildConversationTranscript(RECORDS, null, []);

        expect(transcript.timed).toBe(true);
        expect(
            transcript.segments.map(s => [
                s.index,
                s.startSec,
                s.record,
                s.recordStartSec,
            ]),
        ).toEqual([
            [0, 0, 1, 0],
            [1, 90, 1, 90],
            [2, 100.25, 2, 0.25],
            [3, 110, 2, 10],
        ]);
    });

    it('слова на стыке записей в одну реплику не склеиваются', () => {
        const words = (
            offsetSec: number,
            texts: readonly string[],
        ): CallPageConversationRecord['segments'] =>
            texts.map((text, i) =>
                segmentOf(offsetSec + i, offsetSec + i + 0.9, 'manager', text),
            );
        const records = [
            recordOf(1, 0, 3, words(0, ['Добрый', 'день', 'и'])),
            recordOf(2, 3, 3, words(3, ['снова', 'здравствуйте', 'вам'])),
        ];

        const transcript = buildConversationTranscript(records, null, []);

        expect(transcript.segments.map(s => [s.record, s.text])).toEqual([
            [1, 'Добрый день и'],
            [2, 'снова здравствуйте вам'],
        ]);
    });

    it('у какой-то записи нет сегментов — текст склейки без времени и без номеров записей', () => {
        const records = [recordOf(1, 0, 100, null), recordOf(2, 100, 60, null)];

        const transcript = buildConversationTranscript(
            records,
            'Первая запись.\n— связь прервалась —\nВторая запись.',
            [],
        );

        expect(transcript.timed).toBe(false);
        expect(transcript.segments.map(s => s.text)).toEqual([
            'Первая запись.',
            '— связь прервалась —',
            'Вторая запись.',
        ]);
        expect(transcript.segments.some(s => s.record !== undefined)).toBe(
            false,
        );
    });

    it('реплик с текстом нет ни в одной записи — запасной путь (диалог из разбора)', () => {
        const records = [
            recordOf(1, 0, 10, [segmentOf(0, 2, 'manager', '   ')]),
            recordOf(2, 10, 10, [segmentOf(10, 12, 'client', '')]),
        ];

        const transcript = buildConversationTranscript(records, null, [
            { role: 'manager', text: 'Добрый день.' },
        ]);

        expect(transcript.timed).toBe(false);
        expect(transcript.segments).toHaveLength(1);
    });
});

describe('withHighlightPlaces', () => {
    const { segments } = buildConversationTranscript(RECORDS, null, []);

    it('подсветка на реплике берёт запись и секунду у неё', () => {
        const [placed] = withHighlightPlaces(
            [highlightOf({ segmentIndexes: [2, 3], startSec: 100.25 })],
            segments,
            RECORDS,
        );

        expect(placed).toMatchObject({
            record: 2,
            recordStartSec: 0.25,
            startSec: 100.25,
            segmentIndexes: [2, 3],
        });
    });

    it('реплики нет, секунда есть — запись по секунде общей оси', () => {
        const [placed] = withHighlightPlaces(
            [highlightOf({ startSec: 150 })],
            segments,
            RECORDS,
        );

        expect(placed).toMatchObject({ record: 2, recordStartSec: 50 });
    });

    it('ни реплики, ни секунды — подсветка как есть', () => {
        const input = highlightOf({});

        const [placed] = withHighlightPlaces([input], segments, RECORDS);

        expect(placed).toBe(input);
        expect('record' in placed).toBe(false);
    });

    it('расшифровка без номеров записей — по секунде общей оси', () => {
        const timeless: CallPageSegmentView[] = [
            {
                index: 0,
                startSec: null,
                endSec: null,
                speaker: null,
                text: 'а',
            },
        ];

        const [placed] = withHighlightPlaces(
            [highlightOf({ segmentIndexes: [0], startSec: 105 })],
            timeless,
            RECORDS,
        );

        expect(placed).toMatchObject({ record: 2, recordStartSec: 5 });
    });
});

describe('привязка цитат по склеенным сегментам и полной длительности', () => {
    const { segments } = buildConversationTranscript(RECORDS, null, []);

    it('цитата из первой записи находит свой сегмент', () => {
        const collector = new CallPageHighlightCollector(segments, 160);

        collector.add({
            kind: 'objection',
            label: 'Связь',
            tone: 'warn',
            note: null,
            anchor: {
                quote: 'вы меня слышите',
                startSec: 90,
                endSec: null,
            },
        });

        expect(collector.highlights[0]).toMatchObject({
            segmentIndexes: [1],
            startSec: 90,
        });
    });

    it('секунда второй записи на общей оси проходит проверку полной длительности', () => {
        const whole = new CallPageHighlightCollector(segments, 160);
        const oneRecord = new CallPageHighlightCollector(segments, 60);
        const draft = {
            kind: 'moment' as const,
            label: 'Договорённость',
            tone: 'neutral' as const,
            note: null,
            anchor: { quote: null, startSec: 110, endSec: null },
        };

        expect(whole.add(draft)).not.toBeNull();
        expect(whole.highlights[0].segmentIndexes).toEqual([3]);
        // По длительности одной главной записи (60 с) секунда 110 — «вне записи».
        expect(oneRecord.add(draft)).toBeNull();
    });
});
