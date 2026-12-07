import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';

/**
 * Строка «Что показывали» (решение владельца 07.12.2026): показанное в
 * системе — отдельной строкой сразу после «Показ»; пусто или старый разбор
 * без поля — строки нет.
 */
const labelsOf = (userResult: Record<string, unknown>): string[] => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return buildCallPageFacts(view).map(item => item.label);
};

const factsOf = (userResult: Record<string, unknown>) => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return buildCallPageFacts(view);
};

describe('страница звонка: «Что показывали»', () => {
    it('сразу после «Показ», через запятую, нейтрально', () => {
        const facts = factsOf({
            presentationDone: true,
            productsShown: ['Поиск по ситуации', 'Энциклопедия решений'],
            productsOffered: ['Комплект для бухгалтера'],
        });
        const labels = facts.map(item => item.label);
        expect(labels.indexOf('Что показывали')).toBe(
            labels.indexOf('Показ') + 1,
        );
        expect(labels.indexOf('Что предлагали')).toBe(
            labels.indexOf('Что показывали') + 1,
        );
        expect(
            facts.find(item => item.label === 'Что показывали'),
        ).toMatchObject({
            value: 'Поиск по ситуации, Энциклопедия решений',
            tone: 'neutral',
        });
    });

    it.each<[string, Record<string, unknown>]>([
        ['пустой список', { productsShown: [] }],
        ['старый разбор без поля', {}],
        ['поле не того вида', { productsShown: 'Поиск' }],
    ])('%s — строки нет', (_name, extra) => {
        expect(labelsOf({ presentationDone: true, ...extra })).not.toContain(
            'Что показывали',
        );
    });
});
