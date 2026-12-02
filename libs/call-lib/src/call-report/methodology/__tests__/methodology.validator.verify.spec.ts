import { parseMethodology } from '../methodology.validator';

const config = (
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code: 'new-client',
    title: 'Новый клиент',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Выяснил потребность',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
        },
    ],
    ...over,
});

/**
 * Поле verify конфига (проверка вердиктов, 02.12.2026): объект — проверки
 * кодом, quotes: true — и моделью; не задано — проверок нет, ключа нет.
 */
describe('parseMethodology: проверка вердиктов (verify)', () => {
    it('не задано или null — ключа verify нет (конфиг прежний)', () => {
        for (const input of [config(), config({ verify: null })]) {
            const result = parseMethodology(input);
            expect(result.ok).toBe(true);
            if (result.ok) expect('verify' in result.value).toBe(false);
        }
    });

    it('пустой объект — проверки кодом; quotes true/false сохраняется; лишние поля отбрасываются', () => {
        const values = [
            config({ verify: {} }),
            config({ verify: { quotes: true, extra: 1 } }),
            config({ verify: { quotes: false } }),
        ].map(input => {
            const result = parseMethodology(input);
            return result.ok ? result.value.verify : 'ошибка';
        });
        expect(values).toEqual([{}, { quotes: true }, { quotes: false }]);
    });

    it('не объект или quotes не true/false — ошибка по-русски с путём', () => {
        const errorsOf = (verify: unknown): string[] => {
            const result = parseMethodology(config({ verify }));
            return result.ok ? [] : result.errors;
        };
        expect(errorsOf(true)).toEqual([
            'verify: нужен объект проверки вердиктов, например { "quotes": true }',
        ]);
        expect(errorsOf(['quotes'])).toHaveLength(1);
        expect(errorsOf({ quotes: 'да' })).toEqual([
            'verify.quotes: true — проверять цитаты моделью, false — только проверки по расшифровке',
        ]);
    });
});
