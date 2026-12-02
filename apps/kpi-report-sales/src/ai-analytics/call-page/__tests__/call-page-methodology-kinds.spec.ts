import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'unknown',
        text: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
    },
    {
        startSec: 7,
        endSec: 12,
        speaker: 'unknown',
        text: 'Да, мы хотим работать с вашей системой.',
    },
];

const point = (
    title: string,
    status: string,
    quote: string | null,
    over: Record<string, unknown> = {},
) => ({
    title,
    status,
    mandatory: true,
    quote,
    startSec: null,
    endSec: null,
    ...over,
});

/** Разбор с методикой нового вида: ошибки, слова клиента, счётчики ошибок. */
const ANALYSIS = {
    callType: 'presentation',
    summary: 'Показ.',
    methodology: {
        code: 'new-client',
        title: 'Новый клиент',
        checkpointsDone: 1,
        checkpointsTotal: 1,
        errorsFound: 1,
        errorsChecked: 2,
        spiralsFull: null,
        spiralsMinFull: null,
        checkpoints: [
            point(
                'Подменил совместный просмотр демо-доступом',
                'done',
                'пришлю демо-доступ',
                { kind: 'error' },
            ),
            point('Назвал цену до показа', 'missed', null, { kind: 'error' }),
            point(
                'Клиент сказал, что хочет работать с системой',
                'done',
                'мы хотим работать с вашей системой',
                { subject: 'client' },
            ),
        ],
    },
};

const pageOf = (analysis: unknown) => {
    const view = readCallPageAnalysis(analysis);
    if (view === null) throw new Error('разбор не прочитан');
    return presentCallPage({
        call: {
            startedAt: new Date('2026-12-01T09:00:00.000Z'),
            durationSec: '60',
            segments: SEGMENTS,
            text: SEGMENTS.map(segment => segment.text).join(' '),
            hasAudio: false,
        },
        view,
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });
};

/**
 * Страница звонка и пункты нового вида (01.12.2026): у ошибки «выполнен» —
 * «ошибка допущена» и плохая подсветка; счётчики ошибок — отдельно от доли.
 */
describe('страница звонка: пункты-ошибки и слова клиента', () => {
    const page = pageOf(ANALYSIS);

    it('статусы ошибок словами, вид и чьи слова — у пунктов, счётчики ошибок — в блоке', () => {
        expect(
            page.methodology?.checkpoints.map(item => [
                item.statusTitle,
                item.kind,
                item.subject,
            ]),
        ).toEqual([
            ['Ошибка допущена', 'error', undefined],
            ['Ошибки нет', 'error', undefined],
            ['Выполнен', undefined, 'client'],
        ]);
        expect(page.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            errorsFound: 1,
            errorsChecked: 2,
        });
    });

    it('подсветка: допущенная ошибка — плохо, выполненный пункт о клиенте — хорошо', () => {
        const toneOf = (index: number) =>
            page.highlights.find(
                item =>
                    item.id ===
                    page.methodology?.checkpoints[index].highlightId,
            )?.tone;
        expect(toneOf(0)).toBe('bad');
        expect(toneOf(2)).toBe('good');
    });

    it('ошибки не было, а цитата есть — подсветки нет: цитата рядом с названием ошибки читалась бы как сама ошибка', () => {
        const withQuote = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpoints: [
                    point(
                        'Подменил совместный просмотр демо-доступом',
                        'missed',
                        'пришлю демо-доступ',
                        { kind: 'error' },
                    ),
                ],
            },
        });
        const [only] = withQuote.methodology?.checkpoints ?? [];
        expect(only).toMatchObject({
            statusTitle: 'Ошибки нет',
            tone: 'good',
            highlightId: null,
        });
        expect(
            withQuote.highlights.filter(item => item.kind === 'methodology'),
        ).toEqual([]);
    });

    it('тон пункта посчитан сервером с учётом вида: допущенная ошибка — bad, не было — good, выполненная проверка — good', () => {
        expect(page.methodology?.checkpoints.map(item => item.tone)).toEqual([
            'bad',
            'good',
            'good',
        ]);
    });

    it('тон и подпись для всех сочетаний: проверка/ошибка × выполнен/пропущен/не относится; пункт непроверенной группы — нейтрально', () => {
        const all = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpoints: [
                    point('Проверка выполнена', 'done', null),
                    point('Проверка пропущена', 'missed', null),
                    point('Проверка не к звонку', 'not_applicable', null),
                    point('Ошибка была', 'done', null, { kind: 'error' }),
                    point('Ошибки не было', 'missed', null, { kind: 'error' }),
                    point('Ошибка не к звонку', 'not_applicable', null, {
                        kind: 'error',
                    }),
                    point('Сбой группы', 'not_applicable', null, {
                        kind: 'error',
                        unchecked: true,
                    }),
                ],
            },
        });
        expect(
            all.methodology?.checkpoints.map(item => [
                item.statusTitle,
                item.tone,
                item.unchecked,
            ]),
        ).toEqual([
            ['Выполнен', 'good', undefined],
            ['Пропущен', 'bad', undefined],
            ['Не относится к звонку', 'neutral', undefined],
            ['Ошибка допущена', 'bad', undefined],
            ['Ошибки нет', 'good', undefined],
            ['Не относится к звонку', 'neutral', undefined],
            ['Не проверено из-за сбоя', 'neutral', true],
        ]);
    });

    it('старый разбор без счётчиков: ошибки не входят в запасной счёт доли, счётчиков ошибок нет', () => {
        const legacy = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpointsDone: undefined,
                checkpointsTotal: undefined,
                errorsFound: undefined,
                errorsChecked: undefined,
            },
        });
        expect(legacy.methodology?.checkpointsDone).toBe(1);
        expect(legacy.methodology?.checkpointsTotal).toBe(1);
        expect(legacy.methodology?.errorsFound).toBeUndefined();
    });
});
