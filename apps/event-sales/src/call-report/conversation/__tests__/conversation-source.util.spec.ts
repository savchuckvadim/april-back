import {
    renderTranscriptWithTimecodes,
    stitchConversation,
    type TranscriptSegment,
} from '@lib/call-lib';
import {
    conversationSourceOf,
    pairGapSec,
    recordSourceOf,
    singleSourceOf,
} from '../conversation-source.util';
import { at, makeRow, segmentsOf } from './conversation-source.fixture';

/**
 * Источник разбора из строк расшифровок: одиночная запись (то же выражение,
 * что в конвейере разбора), запись на входе склейки, склеенный разговор.
 */

/** Выражение конвейера разбора звонков сегодня (call-report.processor). */
const pipelineTranscript = (
    segments: TranscriptSegment[] | null,
    text: string,
): string => renderTranscriptWithTimecodes(segments ?? []) || text;

describe('singleSourceOf', () => {
    it('запись с сегментами: расшифровка с метками времени, побайтно как в конвейере', () => {
        const segments = segmentsOf('Здравствуйте');
        const row = makeRow(1, { segments, text: 'не должен попасть в текст' });

        const source = singleSourceOf(row);

        expect(source.transcript).toBe(
            '[00:00] Менеджер: Здравствуйте\n[00:25] Клиент: Слушаю вас',
        );
        expect(source.transcript).toBe(
            pipelineTranscript(segments, row.text as string),
        );
        expect(
            Buffer.from(source.transcript).equals(
                Buffer.from(pipelineTranscript(segments, row.text as string)),
            ),
        ).toBe(true);
        expect(source.segments).toBe(segments);
    });

    it('запись без сегментов: обычный текст, сегментов нет', () => {
        const row = makeRow(2, { segments: null, text: 'Привет, это текст' });

        const source = singleSourceOf(row);

        expect(source.transcript).toBe('Привет, это текст');
        expect(source.transcript).toBe(
            pipelineTranscript(null, 'Привет, это текст'),
        );
        expect(source.segments).toBeNull();
    });

    it('запись с пустыми сегментами: текст, а сегменты — пустой список, как у строки', () => {
        const row = makeRow(3, { segments: [], text: 'Только текст' });

        const source = singleSourceOf(row);

        expect(source.transcript).toBe('Только текст');
        expect(source.transcript).toBe(pipelineTranscript([], 'Только текст'));
        expect(source.segments).toEqual([]);
    });

    it('ни сегментов, ни текста: пустая строка, не null', () => {
        const source = singleSourceOf(
            makeRow(4, { segments: null, text: null }),
        );

        expect(source.transcript).toBe('');
    });

    it('длительность — число из строки секунд; мусор, нуль и минус — null', () => {
        const durationOf = (raw: string | null) =>
            singleSourceOf(makeRow(5, { durationSec: raw })).durationSec;

        expect(durationOf('125')).toBe(125);
        expect(durationOf('12.5')).toBe(12.5);
        expect(durationOf(null)).toBeNull();
        expect(durationOf('abc')).toBeNull();
        expect(durationOf('-3')).toBeNull();
        expect(durationOf('0')).toBeNull();
    });

    it('разговора нет: conversation — null', () => {
        expect(singleSourceOf(makeRow(6)).conversation).toBeNull();
    });
});

describe('recordSourceOf', () => {
    it('запись на входе склейки: номер числом, дата, длительность числом, сегменты, текст', () => {
        const segments = segmentsOf('Алло');
        const row = makeRow(7, {
            activityId: '555',
            callStartedAt: at(30),
            durationSec: '90',
            segments,
            text: 'Алло',
        });

        expect(recordSourceOf(row)).toEqual({
            transcriptionId: 7,
            activityId: '555',
            startedAt: at(30),
            durationSec: 90,
            segments,
            text: 'Алло',
        });
    });

    it('нет текста и длительности — пустой текст и null', () => {
        const record = recordSourceOf(
            makeRow(8, { text: null, durationSec: 'мусор' }),
        );

        expect(record.text).toBe('');
        expect(record.durationSec).toBeNull();
    });
});

describe('conversationSourceOf', () => {
    it('склейка: текст, сегменты и длительность разговора, сам разговор', () => {
        const stitched = stitchConversation([
            recordSourceOf(
                makeRow(1, {
                    segments: segmentsOf('Первая'),
                    durationSec: '60',
                }),
            ),
            recordSourceOf(
                makeRow(2, {
                    callStartedAt: at(120),
                    segments: segmentsOf('Вторая'),
                    durationSec: '40',
                }),
            ),
        ]);

        const source = conversationSourceOf(stitched);

        expect(source.transcript).toBe(stitched.text);
        expect(source.segments).toBe(stitched.segments);
        expect(source.durationSec).toBe(100);
        expect(source.conversation).toBe(stitched);
    });

    it('длительность склейка определить не смогла (нуль) — null', () => {
        const stitched = stitchConversation([
            recordSourceOf(makeRow(1, { durationSec: null })),
            recordSourceOf(makeRow(2, { durationSec: null })),
        ]);
        expect(stitched.durationSec).toBe(0);

        expect(conversationSourceOf(stitched).durationSec).toBeNull();
    });
});

describe('pairGapSec', () => {
    it('секунды между концом первой и началом второй записи', () => {
        const first = makeRow(1, { callStartedAt: at(0), durationSec: '60' });
        const second = makeRow(2, { callStartedAt: at(150) });

        expect(pairGapSec(first, second)).toBe(90);
    });

    it('записи наложились — не меньше нуля', () => {
        const first = makeRow(1, { callStartedAt: at(0), durationSec: '100' });
        const second = makeRow(2, { callStartedAt: at(40) });

        expect(pairGapSec(first, second)).toBe(0);
    });

    it('длительности нет — конец первой записи по последнему сегменту', () => {
        const first = makeRow(1, {
            callStartedAt: at(0),
            durationSec: null,
            segments: segmentsOf('Алло'),
        });
        const second = makeRow(2, { callStartedAt: at(80) });

        expect(pairGapSec(first, second)).toBe(30);
    });

    it('дата одной из записей неизвестна — null', () => {
        const first = makeRow(1, { callStartedAt: null });
        const second = makeRow(2, { callStartedAt: at(80) });

        expect(pairGapSec(first, second)).toBeNull();
        expect(pairGapSec(second, first)).toBeNull();
    });
});
