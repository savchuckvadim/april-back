import { headByLines, tailByLines } from '../conversation-excerpt.util';

/** Реплики `[00:00] Менеджер: реплика 1` … по числу строк. */
const dialogue = (count: number): string[] =>
    Array.from(
        { length: count },
        (_, index) =>
            `[${String(index).padStart(2, '0')}:00] Менеджер: реплика ${index + 1}`,
    );

describe('tailByLines', () => {
    it('текст короче предела — целиком', () => {
        const text = dialogue(3).join('\n');

        expect(tailByLines(text, 1000)).toBe(text);
    });

    it('берутся целые строки с конца, пока влезают вместе с переводами строк', () => {
        const lines = dialogue(10);
        const [one, two] = [lines[9], lines[8]];
        const limit = one.length + 1 + two.length;

        expect(tailByLines(lines.join('\n'), limit)).toBe(`${two}\n${one}`);
        expect(tailByLines(lines.join('\n'), limit - 1)).toBe(one);
    });

    it('результат не длиннее предела, а следующая строка в него уже не помещалась бы', () => {
        const lines = dialogue(200);
        const limit = 500;
        const result = tailByLines(lines.join('\n'), limit);
        const taken = result.split('\n');

        expect(result.length).toBeLessThanOrEqual(limit);
        expect(taken).toEqual(lines.slice(lines.length - taken.length));
        const withNext = [lines[lines.length - taken.length - 1], ...taken];
        expect(withNext.join('\n').length).toBeGreaterThan(limit);
    });

    it('последняя строка длиннее предела — её конец по знакам, без прежних строк', () => {
        const long = `[05:00] Клиент: ${'а'.repeat(50)}${'б'.repeat(30)}`;
        const text = `${dialogue(2).join('\n')}\n${long}`;
        const result = tailByLines(text, 30);

        expect(result).toBe('б'.repeat(30));
        expect(result.length).toBeLessThanOrEqual(30);
    });

    it('текст без переводов строк режется по знакам с конца', () => {
        const text = `${'а'.repeat(100)}${'б'.repeat(40)}`;

        expect(tailByLines(text, 40)).toBe('б'.repeat(40));
        expect(tailByLines('короткий текст', 40)).toBe('короткий текст');
    });

    it('пустые строки и CRLF не мешают', () => {
        expect(tailByLines('раз\r\n\r\n  два  \r\n\r\n', 100)).toBe('раз\nдва');
    });

    it('пустой текст и нулевой предел — пустая строка', () => {
        expect(tailByLines('', 100)).toBe('');
        expect(tailByLines('   \n  ', 100)).toBe('');
        expect(tailByLines('текст', 0)).toBe('');
    });
});

describe('headByLines', () => {
    it('текст короче предела — целиком', () => {
        const text = dialogue(3).join('\n');

        expect(headByLines(text, 1000)).toBe(text);
    });

    it('берутся целые строки с начала, пока влезают', () => {
        const lines = dialogue(10);
        const limit = lines[0].length + 1 + lines[1].length;

        expect(headByLines(lines.join('\n'), limit)).toBe(
            `${lines[0]}\n${lines[1]}`,
        );
        expect(headByLines(lines.join('\n'), limit - 1)).toBe(lines[0]);
    });

    it('результат не длиннее предела, а следующая строка в него уже не помещалась бы', () => {
        const lines = dialogue(200);
        const limit = 500;
        const result = headByLines(lines.join('\n'), limit);
        const taken = result.split('\n');

        expect(result.length).toBeLessThanOrEqual(limit);
        expect(taken).toEqual(lines.slice(0, taken.length));
        expect(
            [...taken, lines[taken.length]].join('\n').length,
        ).toBeGreaterThan(limit);
    });

    it('первая строка длиннее предела — её начало по знакам', () => {
        const long = `${'а'.repeat(30)}${'б'.repeat(50)}`;
        const text = `${long}\n${dialogue(2).join('\n')}`;

        expect(headByLines(text, 30)).toBe('а'.repeat(30));
    });

    it('текст без переводов строк режется по знакам с начала', () => {
        const text = `${'а'.repeat(40)}${'б'.repeat(100)}`;

        expect(headByLines(text, 40)).toBe('а'.repeat(40));
        expect(headByLines('короткий текст', 40)).toBe('короткий текст');
    });

    it('пустой текст и нулевой предел — пустая строка', () => {
        expect(headByLines('', 100)).toBe('');
        expect(headByLines('текст', 0)).toBe('');
    });
});
