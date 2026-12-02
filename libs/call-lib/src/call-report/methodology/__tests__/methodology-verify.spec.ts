import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import {
    locateCheckpointTimes,
    placeCheckpointTimes,
} from '../methodology-checkpoint-times';
import type { CheckpointResult } from '../methodology-result.types';
import type { MethodologyCheckpoint } from '../methodology.types';
import {
    checkCheckpointQuotes,
    exactQuoteStarts,
    quoteWithoutMarks,
    speakerOfPositions,
} from '../methodology-verify';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 5,
        speaker: 'manager',
        text: 'Добрый день, меня зовут Ирина, компания Гарант.',
    },
    {
        startSec: 5,
        endSec: 9,
        speaker: 'client',
        text: 'Здравствуйте, слушаю вас внимательно.',
    },
    {
        startSec: 10,
        endSec: 14,
        speaker: 'manager',
        text: 'Какой у вас бюджет на правовую систему?',
    },
    {
        startSec: 15,
        endSec: 19,
        speaker: 'client',
        text: 'Бюджет у нас примерно сто тысяч в год.',
    },
    {
        startSec: 20,
        endSec: 24,
        speaker: 'unknown',
        text: 'Мы хотим работать с вашей системой.',
    },
];

const config = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const result = (
    code: string,
    quote: string | null,
    over: Partial<CheckpointResult> = {},
): CheckpointResult => ({
    code,
    title: `Пункт ${code}`,
    status: 'done',
    mandatory: true,
    source: 'model',
    quote,
    startSec: null,
    endSec: null,
    ...over,
});

const METHODOLOGY = {
    checkpoints: [
        config('q.greet'),
        config('q.budget'),
        config('q.client_hello', { subject: 'client' }),
        config('q.client_by_manager', { subject: 'client' }),
        config('q.unknown'),
        config('q.mixed'),
        config('q.invented'),
        config('q.no_quote'),
        config('f.invented', { evidence: 'fact' }),
        config('f.client_words', { evidence: 'fact' }),
        config('q.missed'),
        config('r.rule', { evidence: 'fact' }),
    ],
};

const RESULTS: CheckpointResult[] = [
    result('q.greet', 'меня зовут Ирина, компания Гарант'),
    // Слова клиента у пункта о словах менеджера.
    result('q.budget', 'Бюджет у нас примерно сто тысяч в год'),
    result('q.client_hello', 'Здравствуйте, слушаю вас внимательно'),
    // Слова менеджера у пункта о словах клиента.
    result('q.client_by_manager', 'Какой у вас бюджет на правовую систему'),
    // Говорящий не размечен.
    result('q.unknown', 'Мы хотим работать с вашей системой'),
    // Цитата захватила реплики менеджера и клиента.
    result('q.mixed', 'бюджет на правовую систему? Бюджет у нас примерно'),
    result('q.invented', 'Мы гарантируем скидку двадцать процентов навсегда'),
    result('q.no_quote', null),
    result('f.invented', 'Обсудили цену подробно и с примерами расчёта'),
    result('f.client_words', 'Бюджет у нас примерно сто тысяч в год'),
    result('q.missed', 'Мы гарантируем скидку двадцать процентов навсегда', {
        status: 'missed',
    }),
    result('r.rule', null, { source: 'rule' }),
];

/**
 * Проверка вердиктов кодом (02.12.2026): только «выполнен» по ответу
 * модели; цитата не нашлась — только у пунктов с дословной цитатой и при
 * репликах со временем; не та сторона — только у пунктов с дословной
 * цитатой и одной известной стороной в найденных репликах.
 */
describe('checkCheckpointQuotes', () => {
    const check = checkCheckpointQuotes(METHODOLOGY, RESULTS, SEGMENTS);

    it('спорные: цитата не нашлась и слова не той стороны — обе стороны пункта', () => {
        expect(check.disputes).toEqual({
            'q.budget': ['wrong_speaker'],
            'q.client_by_manager': ['wrong_speaker'],
            'q.invented': ['quote_not_found'],
            'q.no_quote': ['quote_not_found'],
        });
    });

    it('без вердикта: неразмеченный говорящий, реплики обеих сторон, пункты-факты, пропуск и правило', () => {
        expect(check.located.map(item => item.code)).toEqual([
            'q.greet',
            'q.client_hello',
            'q.unknown',
            'q.mixed',
            // Факт со словами клиента — не спорный, идёт в проверку моделью.
            'f.client_words',
        ]);
        expect(
            check.located.find(item => item.code === 'q.mixed')?.positions,
        ).toEqual([2, 3]);
        expect(check.located.find(item => item.code === 'q.greet')).toEqual({
            code: 'q.greet',
            quote: 'меня зовут Ирина, компания Гарант',
            positions: [0],
        });
    });

    it('расшифровки без реплик нет — «цитата не найдена» не ставится, проверять моделью нечего', () => {
        for (const segments of [null, [], undefined]) {
            expect(
                checkCheckpointQuotes(METHODOLOGY, RESULTS, segments),
            ).toEqual({
                disputes: {},
                located: [],
                unchecked: [],
                unplaced: [],
            });
        }
    });

    it('сторона найденных реплик: одна известная — она; неизвестная или обе — null', () => {
        expect(speakerOfPositions(SEGMENTS, [0])).toBe('manager');
        expect(speakerOfPositions(SEGMENTS, [1, 3])).toBe('client');
        expect(speakerOfPositions(SEGMENTS, [4])).toBeNull();
        expect(speakerOfPositions(SEGMENTS, [2, 3])).toBeNull();
        expect(speakerOfPositions(SEGMENTS, [3, 4])).toBeNull();
    });
});

describe('locateCheckpointTimes', () => {
    it('отдаёт найденные реплики; время то же, что у placeCheckpointTimes', () => {
        const items = [
            result('a', 'меня зовут Ирина, компания Гарант'),
            result('b', 'Мы гарантируем скидку двадцать процентов навсегда'),
            result('c', null, { source: 'rule' }),
        ];
        const located = locateCheckpointTimes(items, SEGMENTS);
        expect(located.map(item => item.positions)).toEqual([[0], null, null]);
        expect(located.map(item => item.checkpoint)).toEqual(
            placeCheckpointTimes(items, SEGMENTS),
        );
        expect(located[0].checkpoint).toMatchObject({ startSec: 0, endSec: 5 });
    });
});

/**
 * Есть ли цитата — отдельно от поиска места (правка ревью 02.12.2026):
 * дословное вхождение при любой длине, пометки расшифровки снимаются,
 * короткая цитата без вхождения — «не проверено», а не «спорно».
 */
describe('checkCheckpointQuotes: короткие цитаты и пометки расшифровки', () => {
    const replies: TranscriptSegment[] = [
        { startSec: 0, endSec: 2, speaker: 'manager', text: 'Да, давайте.' },
        {
            startSec: 3,
            endSec: 6,
            speaker: 'client',
            text: 'Бюджет у нас примерно сто тысяч.',
        },
        {
            startSec: 7,
            endSec: 10,
            speaker: 'manager',
            text: 'Пришлю вам договор сегодня вечером.',
        },
        { startSec: 11, endSec: 12, speaker: 'client', text: 'Хорошо.' },
        { startSec: 13, endSec: 14, speaker: 'manager', text: 'Хорошо.' },
    ];
    const methodology = {
        checkpoints: [
            config('q.short_present'),
            config('q.short_absent'),
            config('q.marked_client', { subject: 'client' }),
            config('q.marked_manager'),
            config('q.four_words'),
            config('q.twice'),
            config('f.short_absent', { evidence: 'fact' }),
        ],
    };
    const results = [
        result('q.short_present', 'Да, давайте'),
        result('q.short_absent', 'Ну ладно'),
        result(
            'q.marked_client',
            '[00:03] Клиент: Бюджет у нас примерно сто тысяч',
        ),
        result('q.marked_manager', 'Клиент: бюджет у нас примерно'),
        result('q.four_words', 'Пришлю вам договор сегодня'),
        result('q.twice', 'Хорошо'),
        result('f.short_absent', 'Ну ладно'),
    ];
    const check = checkCheckpointQuotes(methodology, results, replies);

    it('короткая цитата есть дословно — не спорно, место найдено; короткой нет — «не проверено», не «спорно»', () => {
        expect(check.disputes).not.toHaveProperty('q.short_present');
        expect(
            check.located.find(item => item.code === 'q.short_present')
                ?.positions,
        ).toEqual([0]);
        expect(check.disputes).not.toHaveProperty('q.short_absent');
        expect(check.unchecked).toEqual(['q.short_absent']);
    });

    it('пометки «[мм:сс]» и «Клиент:» снимаются: цитата находится, сторона сверяется по месту', () => {
        expect(check.disputes).not.toHaveProperty('q.marked_client');
        expect(
            check.located.find(item => item.code === 'q.marked_client'),
        ).toEqual({
            code: 'q.marked_client',
            quote: 'Бюджет у нас примерно сто тысяч',
            positions: [1],
        });
        // Пункт о словах менеджера, а цитата — реплика клиента.
        expect(check.disputes['q.marked_manager']).toEqual(['wrong_speaker']);
    });

    it('цитата из четырёх слов находится; короткая в нескольких местах — без вердикта и без места', () => {
        expect(
            check.located.find(item => item.code === 'q.four_words')?.positions,
        ).toEqual([2]);
        expect(check.disputes).not.toHaveProperty('q.twice');
        expect(check.unplaced).toEqual(['q.twice']);
        // Пункт-факт с короткой цитатой не проверяется вовсе.
        expect(check.unchecked).not.toContain('f.short_absent');
        expect(check.disputes).not.toHaveProperty('f.short_absent');
    });

    it('снятие пометок и дословный поиск', () => {
        expect(
            quoteWithoutMarks(
                '[01:23] Менеджер: Добрый день. [01:25] Клиент: да',
            ),
        ).toBe('Добрый день. да');
        expect(quoteWithoutMarks('Менеджер сказал: «да»')).toBe(
            'Менеджер сказал: «да»',
        );
        expect(exactQuoteStarts(['а', 'б', 'а', 'б'], ['а', 'б'])).toEqual([
            0, 2,
        ]);
        expect(exactQuoteStarts(['а'], ['а', 'б'])).toEqual([]);
        expect(exactQuoteStarts(['а'], [])).toEqual([]);
    });
});
