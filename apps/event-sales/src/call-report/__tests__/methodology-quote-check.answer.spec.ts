import {
    QUOTE_CHECK_BATCH_MAX,
    QUOTE_CHECK_PROMPT,
    QUOTE_CHECK_RETRY_NOTE,
    buildQuoteCheckRequest,
    buildQuoteCheckRequests,
    buildQuoteCheckSchema,
    parseQuoteCheck,
    quoteCheckRetryOf,
} from '../contracts/methodology-quote-check.contract';
import {
    quoteCheckItem as item,
    quoteCheckKeys as keys,
    schemaKeysOf,
} from './methodology-quote-check.fixture';

/**
 * Форма ответа проверки цитат (03.12.2026): объект с обязательным булевым
 * полем на каждый пункт запроса — p1, p2, … по порядку; пустой ответ схеме
 * не соответствует. Ключ → код держит запрос; повтор по пропущенным —
 * своим запросом с ключами снова с p1.
 */
describe('methodology-quote-check.contract: форма ответа', () => {
    it('схема на N пунктов: ключи p1 … pN, все обязательные, лишних нет', () => {
        expect(buildQuoteCheckSchema(3)).toEqual({
            type: 'object',
            properties: {
                p1: { type: 'boolean' },
                p2: { type: 'boolean' },
                p3: { type: 'boolean' },
            },
            required: ['p1', 'p2', 'p3'],
            additionalProperties: false,
        });
    });

    it(`больше ${QUOTE_CHECK_BATCH_MAX} пунктов — несколько запросов по порядку, ключи в каждом свои с p1`, () => {
        const items = Array.from(
            { length: 2 * QUOTE_CHECK_BATCH_MAX + 1 },
            (_, index) => item(`c${index}`),
        );
        const requests = buildQuoteCheckRequests(items);
        expect(requests.map(request => request.codes.length)).toEqual([
            QUOTE_CHECK_BATCH_MAX,
            QUOTE_CHECK_BATCH_MAX,
            1,
        ]);
        expect(requests.flatMap(request => request.codes)).toEqual(
            items.map(entry => entry.code),
        );
        expect(requests.map(schemaKeysOf)).toEqual([
            {
                required: keys(QUOTE_CHECK_BATCH_MAX),
                properties: keys(QUOTE_CHECK_BATCH_MAX),
            },
            {
                required: keys(QUOTE_CHECK_BATCH_MAX),
                properties: keys(QUOTE_CHECK_BATCH_MAX),
            },
            { required: ['p1'], properties: ['p1'] },
        ]);
        // Первый пункт второго и третьего запроса — снова p1.
        expect(requests[1].userContent).toContain(
            `ПУНКТ p1\nУтверждает: Пункт c${QUOTE_CHECK_BATCH_MAX}\n`,
        );
        expect(requests[2].userContent).toContain(
            `ПУНКТ p1\nУтверждает: Пункт c${2 * QUOTE_CHECK_BATCH_MAX}\n`,
        );
        expect(buildQuoteCheckRequests([])).toEqual([]);
    });

    it('повтор — только пункты без ответа, своим запросом с ключами с p1; ответ полный — повтора нет', () => {
        const request = buildQuoteCheckRequest([
            item('a'),
            item('b'),
            item('c'),
        ]);

        const retry = quoteCheckRetryOf(request, new Map([['b', false]]));

        expect(retry?.codes).toEqual(['a', 'c']);
        expect(retry && schemaKeysOf(retry)).toEqual({
            required: ['p1', 'p2'],
            properties: ['p1', 'p2'],
        });
        expect(retry?.userContent).toContain('ПУНКТ p1\nУтверждает: Пункт a\n');
        expect(retry?.userContent).toContain('ПУНКТ p2\nУтверждает: Пункт c\n');
        expect(retry?.userContent).not.toContain('Пункт b');
        expect(retry?.prompt).toBe(QUOTE_CHECK_PROMPT);
        expect(request.retry).toBe(false);
        expect(retry?.retry).toBe(true);
        expect(
            quoteCheckRetryOf(
                request,
                new Map([
                    ['a', true],
                    ['b', false],
                    ['c', true],
                ]),
            ),
        ).toBeNull();
    });

    it('повтор по всем пунктам (пустой ответ) — не копия первого запроса: задание начинается с пометки повтора', () => {
        const request = buildQuoteCheckRequest([item('a'), item('b')]);

        const retry = quoteCheckRetryOf(request, new Map());

        expect(retry?.codes).toEqual(request.codes);
        expect(retry?.schema).toEqual(request.schema);
        expect(request.userContent.startsWith(QUOTE_CHECK_RETRY_NOTE)).toBe(
            false,
        );
        expect(retry?.userContent).toBe(
            `${QUOTE_CHECK_RETRY_NOTE}\n\n${request.userContent}`,
        );
        expect(retry?.userContent).not.toBe(request.userContent);
        // Пометка без кодов пунктов и с требованием ответа по каждому ключу.
        expect(QUOTE_CHECK_RETRY_NOTE).toMatch(/^ПОВТОРНЫЙ ЗАПРОС: /);
        expect(QUOTE_CHECK_RETRY_NOTE).toContain('по каждому ключу');
        expect(QUOTE_CHECK_RETRY_NOTE).not.toMatch(/\bp\d|[a-z]+\.[a-z]+/);
    });

    it('ответ: ключ → код по порядку; ключа нет или не булево — пункта нет; лишние ключи не читаются; не объект — null', () => {
        const answers = parseQuoteCheck(
            {
                p1: false,
                p2: 'нет',
                p3: true,
                p9: false,
                a: true,
                code: 'b',
            },
            ['a', 'b', 'c', 'd'],
        );
        expect(answers && [...answers]).toEqual([
            ['a', false],
            ['c', true],
        ]);
        expect(parseQuoteCheck({}, ['a'])).toEqual(new Map());
        // Прежняя форма (список записей) не поддерживается: ответа нет.
        expect(
            parseQuoteCheck({ checkpoints: [{ code: 'a', proves: true }] }, [
                'a',
            ]),
        ).toEqual(new Map());
        expect(parseQuoteCheck(null, ['a'])).toBeNull();
        expect(parseQuoteCheck('нет', ['a'])).toBeNull();
        expect(parseQuoteCheck([true], ['a'])).toBeNull();
    });
});
