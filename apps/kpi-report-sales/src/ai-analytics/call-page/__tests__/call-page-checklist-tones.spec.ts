import { CALL_PAGE_FACT_LABELS } from '../call-page.const';
import {
    checklistFactsOf,
    FIVE_K_PROD,
    fiveKFact,
    HVOST_PROD,
    hvostFact,
    tonesOf,
} from './call-page-checklist-tones.fixture';

/**
 * Строки «Чек-лист ХВОСТ» / «Чек-лист 5К» по пунктам у разбора без ответов по
 * пунктам (03.12.2026): пункт — по тексту, строка вывода — окраской блока,
 * прочий текст — нейтрально. `value`, `tone` и `items` — как раньше.
 */
describe('страница звонка: пункты чек-листов по тексту разбора', () => {
    it('«Хвост» с прода: пункты по отметкам, ИТОГ — окраской блока; value и tone как раньше', () => {
        const fact = hvostFact({ hvostAnalysis: HVOST_PROD });
        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            ...HVOST_PROD.split('\n').map((text, index) => ({
                text,
                tone: ['bad', 'good', 'bad', 'bad', 'bad', 'bad'][index],
            })),
        ]);
        expect(fact).toMatchObject({
            value: `не выполнен.\n${HVOST_PROD}`,
            tone: 'bad',
            highlightId: null,
            items: [],
        });
    });

    it('5К с прода: содержательный текст и отказы вне словаря — нейтрально, «не выяснено» — красное', () => {
        const fact = fiveKFact({ fiveKAnalysis: FIVE_K_PROD });
        expect(tonesOf(fact)).toEqual([
            'bad',
            'neutral',
            'neutral',
            'bad',
            'neutral',
            'bad',
        ]);
        expect(fact.lines.map(line => line.text)).toEqual([
            'не выполнен.',
            ...FIVE_K_PROD.split('\n'),
        ]);
        expect(fact).toMatchObject({
            value: `не выполнен.\n${FIVE_K_PROD}`,
            tone: 'bad',
        });
    });

    it('«Хвост»: пункты 2–5 без отметок — нейтрально, «не выяснен» — красное', () => {
        const fact = hvostFact({
            hvostAnalysis: [
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось',
                '2. ЧТО ПРЕДЛОЖИЛИ — ничего конкретного',
                '3. РЕАКЦИЯ НА ЦЕНУ — цена не прозвучала',
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не выяснен',
                '5. ВЫХОД НА РЕШЕНИЕ — следующий звонок без даты',
            ].join('\n'),
        });
        expect(tonesOf(fact)).toEqual([
            'bad',
            'good',
            'neutral',
            'neutral',
            'bad',
            'neutral',
        ]);
    });

    it('вывод без «ИТОГ» после зелёного пункта — окраской блока; «Хвост не пройден: …» — нейтрально', () => {
        const fact = hvostFact({
            hvostAnalysis: [
                '5. ВЫВОД НА РЕШЕНИЕ — ✓ договорились о звонке 05.12',
                'Итоговая оценка: хвост не пройден',
                'Хвост не пройден: цена не прозвучала.',
            ].join('\n'),
        });
        expect(tonesOf(fact)).toEqual(['bad', 'good', 'bad', 'neutral']);
    });

    it('нераспознанный текст после зелёного пункта — своими строками, нейтрально', () => {
        const fact = fiveKFact({
            fiveKAnalysis: [
                'КЛИЕНТ — ✓ юрист',
                'О коллегах разговора не было,',
                'конкурента клиент не назвал.',
            ].join('\n'),
        });
        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            { text: 'КЛИЕНТ — ✓ юрист', tone: 'good' },
            { text: 'О коллегах разговора не было,', tone: 'neutral' },
            { text: 'конкурента клиент не назвал.', tone: 'neutral' },
        ]);
    });

    it('пройденный блок: ИТОГ — зелёное, текст без результата — нейтрально', () => {
        const fact = hvostFact({
            hvostDone: true,
            hvostAnalysis: [
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да',
                'подробности ниже',
                'ИТОГ: хвост пройден',
            ].join('\n'),
        });
        expect(fact.lines).toEqual([
            { text: 'выполнен.', tone: 'good' },
            { text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да', tone: 'good' },
            { text: 'подробности ниже', tone: 'neutral' },
            { text: 'ИТОГ: хвост пройден', tone: 'good' },
        ]);
    });

    it('fiveKAnalysis числом, массивом и объектом: без исключений, объект — строками блоков', () => {
        for (const fiveKAnalysis of [42, ['КЛИЕНТ — юрист']]) {
            expect(fiveKFact({ fiveKAnalysis })).toMatchObject({
                value: 'не выполнен',
                lines: [],
            });
        }
        const fact = fiveKFact({
            fiveKAnalysis: { client: true, company: false, colleagues: null },
        });
        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            { text: 'Клиент: да', tone: 'good' },
            { text: 'Компания: нет', tone: 'bad' },
            { text: 'Коллеги: не выяснено', tone: 'bad' },
        ]);
    });

    it('пункты не распознаны или разбора нет — lines пустой; у других строк итогов lines пустой', () => {
        expect(
            fiveKFact({ fiveKAnalysis: 'коллеги не выяснены' }),
        ).toMatchObject({
            value: 'не выполнен. коллеги не выяснены',
            tone: 'bad',
            lines: [],
        });
        expect(hvostFact({ hvostDone: true })).toMatchObject({
            value: 'выполнен',
            lines: [],
        });
        const others = checklistFactsOf({
            hvostDone: false,
            hvostAnalysis: HVOST_PROD,
            needsFound: true,
            needs: ['отчётность'],
            reportComparison: 'В отчёте «хвост» отмечен, в разговоре — нет.',
        }).filter(fact => fact.label !== CALL_PAGE_FACT_LABELS.hvost);
        expect(others.length).toBeGreaterThan(2);
        expect(others.every(fact => fact.lines.length === 0)).toBe(true);
    });
});
