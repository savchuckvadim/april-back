import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import {
    locateCheckpointTimes,
    placeCheckpointTimes,
} from '../methodology-checkpoint-times';
import type { CheckpointResult } from '../methodology-result.types';
import type { MethodologyCheckpoint } from '../methodology.types';
import {
    checkCheckpointQuotes,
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
            ).toEqual({ disputes: {}, located: [] });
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
