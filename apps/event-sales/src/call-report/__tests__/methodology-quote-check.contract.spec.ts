import type { MethodologyCheckpoint, TranscriptSegment } from '@lib/call-lib';
import {
    QUOTE_CHECK_CONTEXT_MAX_CHARS,
    QUOTE_CHECK_PROMPT,
    buildQuoteCheckRequests,
    quoteCheckItemsOf,
    renderQuoteCheckItems,
} from '../contracts/methodology-quote-check.contract';
import { quoteCheckItem as item } from './methodology-quote-check.fixture';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 4,
        speaker: 'manager',
        text: 'Какой у вас бюджет на правовую систему?',
    },
    {
        startSec: 5,
        endSec: 9,
        speaker: 'client',
        text: 'Бюджет у нас примерно сто тысяч в год.',
    },
    {
        startSec: 10,
        endSec: 14,
        speaker: 'unknown',
        text: 'Хорошо, тогда подберём комплект под эти деньги.',
    },
];

const checkpoint = (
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

const METHODOLOGY = {
    checkpoints: [
        checkpoint('pres.budget', {
            title: 'Выяснил бюджет',
            hint: 'клиент назвал сумму',
        }),
        checkpoint('pres.wants', {
            title: 'Клиент сказал, что хочет работать',
            subject: 'client',
        }),
        checkpoint('pres.demo', {
            title: 'Подменил показ демо-доступом',
            kind: 'error',
        }),
        checkpoint('pres.price', {
            title: 'Обсудили цену',
            evidence: 'fact',
        }),
    ],
};

/**
 * Проверка цитат моделью (verify.quotes, 02.12.2026): короткий запрос без
 * расшифровки — пункт, чьи слова нужны, цитата и реплики рядом; ответ —
 * доказывает ли цитата пункт.
 */
describe('methodology-quote-check.contract', () => {
    it('пункт: утверждение с подсказкой, вид, чьи слова, реплики до и после с подписью говорящего', () => {
        const items = quoteCheckItemsOf(
            METHODOLOGY,
            [
                {
                    code: 'pres.budget',
                    quote: 'Бюджет у нас примерно сто тысяч',
                    positions: [1],
                },
                {
                    code: 'pres.wants',
                    quote: 'Какой у вас бюджет',
                    positions: [0],
                },
                {
                    code: 'pres.demo',
                    quote: 'подберём комплект',
                    positions: [2],
                },
                {
                    code: 'pres.price',
                    quote: 'сто тысяч в год',
                    positions: [1],
                },
                { code: 'pres.ghost', quote: 'нет такого', positions: [0] },
            ],
            SEGMENTS,
        );

        expect(items).toEqual([
            {
                code: 'pres.budget',
                claim: 'Выяснил бюджет (клиент назвал сумму)',
                subject: 'manager',
                kind: 'check',
                quote: 'Бюджет у нас примерно сто тысяч',
                before: 'Менеджер: Какой у вас бюджет на правовую систему?',
                after: 'Хорошо, тогда подберём комплект под эти деньги.',
            },
            {
                code: 'pres.wants',
                claim: 'Клиент сказал, что хочет работать',
                subject: 'client',
                kind: 'check',
                quote: 'Какой у вас бюджет',
                // Цитата в начале разговора — реплики до нет.
                before: null,
                after: 'Клиент: Бюджет у нас примерно сто тысяч в год.',
            },
            {
                code: 'pres.demo',
                claim: 'Подменил показ демо-доступом',
                subject: 'manager',
                kind: 'error',
                quote: 'подберём комплект',
                before: 'Клиент: Бюджет у нас примерно сто тысяч в год.',
                after: null,
            },
            {
                code: 'pres.price',
                claim: 'Обсудили цену',
                // Пункт-факт: годятся слова любой стороны.
                subject: null,
                kind: 'check',
                quote: 'сто тысяч в год',
                before: 'Менеджер: Какой у вас бюджет на правовую систему?',
                after: 'Хорошо, тогда подберём комплект под эти деньги.',
            },
        ]);
    });

    it('длинная реплика рядом обрезается к цитате: до — хвост, после — начало', () => {
        const long = 'слово '.repeat(200).trim();
        const [only] = quoteCheckItemsOf(
            METHODOLOGY,
            [{ code: 'pres.budget', quote: 'цитата', positions: [1] }],
            [
                { ...SEGMENTS[0], text: `${long} начало` },
                SEGMENTS[1],
                { ...SEGMENTS[2], text: `конец ${long}` },
            ],
        );
        expect(only.before?.startsWith('Менеджер: …')).toBe(true);
        expect(only.before?.endsWith('начало')).toBe(true);
        expect(only.before?.length).toBe(
            'Менеджер: …'.length + QUOTE_CHECK_CONTEXT_MAX_CHARS,
        );
        expect(only.after?.startsWith('конец')).toBe(true);
        expect(only.after?.endsWith('…')).toBe(true);
    });

    it('задание: строгий промпт без расшифровки, пункты блоками под ключами p1, p2 без кодов, схема — обязательное булево поле на пункт', () => {
        const [request] = buildQuoteCheckRequests([
            {
                ...item('pres.budget'),
                claim: 'Выяснил бюджет',
                before: 'Менеджер: Какой бюджет?',
                after: null,
                quote: 'сто тысяч',
            },
            {
                ...item('pres.price'),
                claim: 'Обсудили цену',
                subject: null,
                kind: 'error',
                quote: 'дорого',
            },
        ]);

        expect(request.prompt).toBe(QUOTE_CHECK_PROMPT);
        expect(QUOTE_CHECK_PROMPT).toContain('Сомневаешься — false.');
        expect(QUOTE_CHECK_PROMPT).toContain('это только вопрос');
        expect(QUOTE_CHECK_PROMPT).toContain(
            '(p1, p2, … как в строке «ПУНКТ»)',
        );
        expect(QUOTE_CHECK_PROMPT).toContain(
            'пропуск пункта или пустой ответ — ошибка',
        );
        expect(QUOTE_CHECK_PROMPT).not.toContain('code — код пункта');
        expect(request.userContent).toBe(
            [
                'ПУНКТЫ ДЛЯ ПРОВЕРКИ:',
                '',
                'ПУНКТ p1',
                'Утверждает: Выяснил бюджет',
                'Вид: проверка — менеджер это сделал',
                'Чьи слова нужны: менеджера',
                'Реплика до: Менеджер: Какой бюджет?',
                'Цитата: «сто тысяч»',
                'Реплика после: —',
                '',
                'ПУНКТ p2',
                'Утверждает: Обсудили цену',
                'Вид: ошибка менеджера — ошибка была',
                'Чьи слова нужны: любой стороны (факт разговора)',
                'Реплика до: —',
                'Цитата: «дорого»',
                'Реплика после: —',
            ].join('\n'),
        );
        // Код пункта модели не показывается — ключ → код держит запрос.
        expect(request.userContent).not.toContain('pres.');
        expect(request.codes).toEqual(['pres.budget', 'pres.price']);
        expect(request.items.map(entry => entry.code)).toEqual(request.codes);
        expect(request.schema).toEqual({
            type: 'object',
            properties: {
                p1: { type: 'boolean' },
                p2: { type: 'boolean' },
            },
            required: ['p1', 'p2'],
            additionalProperties: false,
        });
        expect(renderQuoteCheckItems([])).toBe('ПУНКТЫ ДЛЯ ПРОВЕРКИ:\n\n');
    });
});
