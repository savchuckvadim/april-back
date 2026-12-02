import {
    buildSpeakerLabelsUserContent,
    CALL_SPEAKER_LABELS_PROMPT,
    CALL_SPEAKER_LABELS_SCHEMA,
    CALL_SPEAKER_LABELS_SCHEMA_NAME,
    parseSpeakerLabelsResponse,
    renderSpeakerLabelLine,
} from '../contracts/call-speaker-labels.contract';
import { SPEAKER_LABEL_LINE_MAX_CHARS } from '../speaker-labels/speaker-labels.const';

/**
 * Контракт задания «кто говорит»: строгая схема, вход по номерам строк и
 * разбор ответа — подпись только у строк своего окна.
 */
describe('call-speaker-labels.contract', () => {
    describe('схема и задание', () => {
        it('имя роли — call_speaker_labels', () => {
            expect(CALL_SPEAKER_LABELS_SCHEMA_NAME).toBe('call_speaker_labels');
        });

        it('строгая схема: массив labels из { i: целое, s: manager | client | unknown }', () => {
            expect(CALL_SPEAKER_LABELS_SCHEMA).toEqual({
                type: 'object',
                properties: {
                    labels: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                i: { type: 'integer', minimum: 0 },
                                s: {
                                    type: 'string',
                                    enum: ['manager', 'client', 'unknown'],
                                },
                            },
                            required: ['i', 's'],
                            additionalProperties: false,
                        },
                    },
                },
                required: ['labels'],
                additionalProperties: false,
            });
        });

        it('задание называет стороны, секретаря относит к клиенту и запрещает выдумывать', () => {
            expect(CALL_SPEAKER_LABELS_PROMPT).toContain(
                'manager — менеджер: сотрудник компании-продавца',
            );
            expect(CALL_SPEAKER_LABELS_PROMPT).toContain(
                'в том числе секретарь',
            );
            expect(CALL_SPEAKER_LABELS_PROMPT).toContain(
                'не выдумывай: сомневаешься — unknown',
            );
            expect(CALL_SPEAKER_LABELS_PROMPT).toContain(
                'каждый номер из блока «РАЗМЕТЬ» — ровно один раз',
            );
            expect(CALL_SPEAKER_LABELS_PROMPT).toContain(
                'продолжай её последовательно: тот же человек — та же сторона',
            );
        });
    });

    describe('вход модели', () => {
        const lines = (count: number) =>
            Array.from({ length: count }, (_, index) => ({
                startSec: index * 5,
                text: `Фраза ${index}`,
            }));

        it('строка — «номер | [мм:сс] | текст», со стороной — «номер | [мм:сс] | сторона | текст»', () => {
            const line = { startSec: 65, text: '  Добрый\nдень  ' };

            expect(renderSpeakerLabelLine(7, line)).toBe(
                '7 | [01:05] | Добрый день',
            );
            expect(renderSpeakerLabelLine(7, line, 'client')).toBe(
                '7 | [01:05] | client | Добрый день',
            );
        });

        it('длинная строка обрезается до предела с многоточием', () => {
            const line = renderSpeakerLabelLine(0, {
                startSec: 0,
                text: 'а'.repeat(SPEAKER_LABEL_LINE_MAX_CHARS + 50),
            });

            expect(line).toBe(
                `0 | [00:00] | ${'а'.repeat(SPEAKER_LABEL_LINE_MAX_CHARS)}…`,
            );
        });

        it('контекст до — уже размечен, контекст после — без подписей, наша компания сверху', () => {
            const content = buildSpeakerLabelsUserContent({
                lines: lines(6),
                window: { contextFrom: 1, from: 2, to: 4, contextTo: 5 },
                assigned: ['manager', 'client'],
                ownOrgNames: ['Альфа-центр', 'альфа-центр', 'Апрель'],
            });

            expect(content).toBe(
                [
                    'Наша компания (компания менеджера): «Альфа-центр», «Апрель».',
                    '',
                    'КОНТЕКСТ ДО (уже размечено):',
                    '1 | [00:05] | client | Фраза 1',
                    '',
                    'РАЗМЕТЬ СТРОКИ 2–3:',
                    '2 | [00:10] | Фраза 2',
                    '3 | [00:15] | Фраза 3',
                    '',
                    'КОНТЕКСТ ПОСЛЕ (не размечай):',
                    '4 | [00:20] | Фраза 4',
                ].join('\n'),
            );
        });

        it('первое окно: без контекста до и без наших названий — только размечаемые строки', () => {
            const content = buildSpeakerLabelsUserContent({
                lines: lines(2),
                window: { contextFrom: 0, from: 0, to: 2, contextTo: 2 },
                assigned: [],
                ownOrgNames: [],
            });

            expect(content).toBe(
                [
                    'РАЗМЕТЬ СТРОКИ 0–1:',
                    '0 | [00:00] | Фраза 0',
                    '1 | [00:05] | Фраза 1',
                ].join('\n'),
            );
        });
    });

    describe('разбор ответа', () => {
        it('верный ответ — подпись на каждую строку окна', () => {
            const labels = parseSpeakerLabelsResponse(
                {
                    labels: [
                        { i: 10, s: 'manager' },
                        { i: 11, s: 'client' },
                        { i: 12, s: 'unknown' },
                    ],
                },
                10,
                13,
            );

            expect(labels).toEqual(
                new Map([
                    [10, 'manager'],
                    [11, 'client'],
                    [12, 'unknown'],
                ]),
            );
        });

        it('пропущенные строки остаются без подписи (дальше — unknown)', () => {
            const labels = parseSpeakerLabelsResponse(
                { labels: [{ i: 10, s: 'manager' }] },
                10,
                13,
            );

            expect(labels).toEqual(new Map([[10, 'manager']]));
        });

        it('незнакомая подпись, дробный и чужой номер — запись пропускается', () => {
            const labels = parseSpeakerLabelsResponse(
                {
                    labels: [
                        { i: 10, s: 'operator' },
                        { i: 10.5, s: 'manager' },
                        { i: '11', s: 'client' },
                        { i: 9, s: 'manager' },
                        { i: 13, s: 'client' },
                        { i: 12, s: 'client' },
                        'мусор',
                    ],
                },
                10,
                13,
            );

            expect(labels).toEqual(new Map([[12, 'client']]));
        });

        it('номер с двумя разными подписями — unknown, повтор той же — как есть', () => {
            const labels = parseSpeakerLabelsResponse(
                {
                    labels: [
                        { i: 10, s: 'manager' },
                        { i: 10, s: 'client' },
                        { i: 11, s: 'client' },
                        { i: 11, s: 'client' },
                    ],
                },
                10,
                12,
            );

            expect(labels).toEqual(
                new Map([
                    [10, 'unknown'],
                    [11, 'client'],
                ]),
            );
        });

        it('не объект или нет массива labels — null (запрос не удался)', () => {
            expect(parseSpeakerLabelsResponse(null, 0, 2)).toBeNull();
            expect(parseSpeakerLabelsResponse('labels', 0, 2)).toBeNull();
            expect(
                parseSpeakerLabelsResponse({ labels: 'manager' }, 0, 2),
            ).toBeNull();
            expect(parseSpeakerLabelsResponse({}, 0, 2)).toBeNull();
        });
    });
});
