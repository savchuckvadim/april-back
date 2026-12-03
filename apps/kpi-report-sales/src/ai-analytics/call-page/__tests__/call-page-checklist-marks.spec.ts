import {
    FIVE_K_PROD,
    fiveKFact,
    hvostFact,
    tonesOf,
} from './call-page-checklist-tones.fixture';

/**
 * Пункты чек-листов при ответах по пунктам (hvostSteps / fiveKItems,
 * обязательны с 01.09.2026): окраска пункта — только по ответу на его блок,
 * отметки и слова текста не учитываются; строка вывода — окраской блока.
 */
describe('страница звонка: пункты чек-листов по ответам на пункты', () => {
    it('ответ главнее текста: ✓ при false — красное, «не выяснено» при true — зелёное, нет ответа — нейтрально', () => {
        const fact = fiveKFact({
            fiveKAnalysis: FIVE_K_PROD,
            fiveKItems: {
                client: true,
                company: false,
                colleagues: true,
                competitor: null,
            },
        });
        expect(tonesOf(fact)).toEqual([
            'bad',
            'good',
            'bad',
            'good',
            'neutral',
            'neutral',
        ]);
        const hvost = hvostFact({
            hvostAnalysis: [
                '2. ЧТО ПРЕДЛОЖИЛИ — ✓ комплект',
                '3. РЕАКЦИЯ НА ЦЕНУ — спокойно',
                'ИТОГ: не пройден',
            ].join('\n'),
            hvostSteps: { offered: false, priceReaction: true },
        });
        expect(tonesOf(hvost)).toEqual(['bad', 'bad', 'good', 'bad']);
    });

    it('отказы 5К вне словаря: без ответов — нейтрально, при fiveKItems=false — красное', () => {
        const fiveKAnalysis = [
            'КЛИЕНТ — неясно',
            'КОМПАНИЯ — не названа',
            'КОЛЛЕГИ — менеджер не спросил о коллегах',
            'КОНКУРЕНТ — информации нет',
            'КРИТЕРИИ ВЫБОРА — не определены',
        ].join('\n');
        expect(tonesOf(fiveKFact({ fiveKAnalysis }))).toEqual([
            'bad',
            ...Array<string>(5).fill('neutral'),
        ]);
        const fiveKItems = {
            client: false,
            company: false,
            colleagues: false,
            competitor: false,
            criteria: false,
        };
        expect(tonesOf(fiveKFact({ fiveKAnalysis, fiveKItems }))).toEqual(
            Array<string>(6).fill('bad'),
        );
    });

    it('правило обрыва связи: «не дошли: связь прервалась.» — нейтрально по тексту и при null в ответах', () => {
        const hvostAnalysis = [
            '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось',
            '5. ВЫХОД НА РЕШЕНИЕ — не дошли: связь прервалась.',
            'ИТОГ: хвост не пройден.',
        ].join('\n');
        const expected = ['bad', 'good', 'neutral', 'bad'];
        expect(tonesOf(hvostFact({ hvostAnalysis }))).toEqual(expected);
        const hvostSteps = { desire: true, decisionWay: null };
        expect(tonesOf(hvostFact({ hvostAnalysis, hvostSteps }))).toEqual(
            expected,
        );
        const fiveK = fiveKFact({
            fiveKAnalysis:
                'КЛИЕНТ — юрист\nКОЛЛЕГИ — не дошли: связь прервалась.',
            fiveKItems: { client: true, colleagues: null },
        });
        expect(tonesOf(fiveK)).toEqual(['bad', 'good', 'neutral']);
    });

    it('пункт без блока анкеты и прочий текст при ответах — нейтрально', () => {
        const fact = hvostFact({
            hvostAnalysis: [
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось',
                '2. Кто будет работать — ✓ главбух',
                'подробности ниже',
            ].join('\n'),
            hvostSteps: { desire: false, offered: true },
        });
        expect(tonesOf(fact)).toEqual(['bad', 'bad', 'neutral', 'neutral']);
    });

    it('объект в fiveKAnalysis и ответы — окраска по ответам', () => {
        const fact = fiveKFact({
            fiveKAnalysis: { client: true, company: false, colleagues: null },
            fiveKItems: { client: false, company: true },
        });
        expect(tonesOf(fact)).toEqual(['bad', 'bad', 'good', 'neutral']);
    });

    it.each([
        ['нет ответов', null],
        ['строка', 'true'],
        ['массив', [true, false]],
        ['прежний набор ключей', { offer: true, complect: false }],
        ['все ответы null', { offered: null, priceReaction: null }],
        ['значения не true / false', { offered: 'true', priceReaction: 1 }],
    ])('ответы не того вида (%s) — окраска по тексту', (_title, hvostSteps) => {
        const fact = hvostFact({
            hvostAnalysis: '2. ЧТО ПРЕДЛОЖИЛИ — ✓ комплект\nИТОГ: не пройден',
            hvostSteps,
        });
        expect(tonesOf(fact)).toEqual(['bad', 'good', 'bad']);
    });
});
