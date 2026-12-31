import { breakLongWord } from '../direct-pdf/lib/break-long-word.util';

/** Части слова без пустых строк, которыми отмечены переносы без знака. */
const partsOf = (word: string): string[] => breakLongWord(word).filter(Boolean);

describe('breakLongWord', () => {
    it('слово, которое входит в строку, остаётся целым', () => {
        for (const word of [
            'Гарант-Сервис-Регионы',
            '40702810000000000001',
            'ответственностью',
            '02.11.2026',
            ' ',
        ]) {
            expect(breakLongWord(word)).toEqual([word]);
        }
    });

    it('длинное слово рвётся после дефиса, точки и косой черты', () => {
        expect(partsOf('Константинопольская-Верхнеудинская')).toEqual([
            'Константинопольская-',
            'Верхнеудинская',
        ]);
        expect(partsOf('https://online.example.test/crm/99325/')).toEqual([
            'https://',
            'online.',
            'example.',
            'test/',
            'crm/',
            '99325/',
        ]);
    });

    it('сплошной текст режется на куски уже колонки', () => {
        const parts = partsOf('х'.repeat(45));

        expect(parts).toHaveLength(5);
        expect(Math.max(...parts.map(part => part.length))).toBe(10);
    });

    it('между частями стоит пустая строка: перенос без лишнего дефиса', () => {
        const parts = breakLongWord('ГС-2026/12-30/ИНТЕРНЕТ-ПРОКСИМА');

        parts.forEach((part, index) =>
            expect(part === '').toBe(index % 2 === 1),
        );
    });

    it('ни один знак не теряется и не добавляется', () => {
        for (const word of [
            'buhgalteria-otdel-prodazh@south-russian-company.example.test',
            '«Гарант-Сервис-Регионы-Северо-Запад»',
            '---///...-----------------------',
            'ж'.repeat(100),
            '😀'.repeat(30),
        ]) {
            expect(breakLongWord(word).join('')).toBe(word);
        }
    });
});
