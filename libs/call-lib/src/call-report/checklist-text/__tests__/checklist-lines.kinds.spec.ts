import { checklistLinePatterns } from '../checklist-lines.patterns';
import {
    FIVE_K_TEXT_BLOCKS,
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
} from '../index';
import { fiveKShape, hvostShape } from './checklist-lines.fixture';

describe('parseChecklistLines: вид строки и блок анкеты', () => {
    it('строки не склеиваются: продолжение пункта — прочий текст', () => {
        expect(
            parseHvostAnalysisLines(
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось:\r\n\r\n' +
                    '«удобно искать практику»\n12.11.2026 обещал перезвонить',
            ),
        ).toEqual([
            {
                text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось:',
                kind: 'item',
                key: 'desire',
                result: 'done',
                verdict: 'done',
            },
            {
                text: '«удобно искать практику»',
                kind: 'other',
                key: null,
                result: 'unknown',
                verdict: null,
            },
            {
                text: '12.11.2026 обещал перезвонить',
                kind: 'other',
                key: null,
                result: 'unknown',
                verdict: null,
            },
        ]);
        expect(
            fiveKShape(
                'КЛИЕНТ — юрист',
                'КЛИЕНТА интересуют ГОСТы',
                'КОЛЛЕГИ:',
            ),
        ).toEqual([
            'item/client/unknown',
            'other/-/unknown',
            'item/colleagues/missed',
        ]);
    });

    it('одно название без разделителя — по тексту не понять, пусто после разделителя — не выполнен', () => {
        expect(
            fiveKShape(
                '**КЛИЕНТ**',
                'юрист, ищет практику',
                'КОМПАНИЯ (сфера)',
                'КОЛЛЕГИ —',
                'КОНКУРЕНТ:',
                '— КРИТЕРИИ ВЫБОРА',
            ),
        ).toEqual([
            'item/client/unknown',
            'other/-/unknown',
            'item/company/unknown',
            'item/colleagues/missed',
            'item/competitor/missed',
            'item/criteria/unrated',
        ]);
    });

    it('строка вывода: ИТОГ, Итого, Итоговая оценка, Вывод, Общий вывод, Резюме — в том числе в разметке', () => {
        expect(
            hvostShape(
                '5. ВЫХОД НА РЕШЕНИЕ — ✓ договорились созвониться',
                'Итоговая оценка: хвост не пройден',
                '**ИТОГ:** хвост не пройден',
                '- Итого — не пройден',
                '### Вывод: не пройден',
                'Общий вывод: не пройден',
                '__Резюме__ — не пройден',
                'Хвост не пройден: цена не прозвучала.',
            ),
        ).toEqual([
            'item/decisionWay/done',
            ...Array<string>(6).fill('summary/-/unknown'),
            'other/-/unknown',
        ]);
    });

    it('«ВЫВОД НА РЕШЕНИЕ» — пункт, не строка вывода', () => {
        expect(
            hvostShape(
                '5. ВЫВОД НА РЕШЕНИЕ — ✓ договорились о звонке 05.12',
                'ВЫВОД НА РЕШЕНИЕ — ✗ без даты',
            ),
        ).toEqual(['item/decisionWay/done', 'item/decisionWay/missed']);
    });

    it('названия: разметка, любые тире, номера «1)» и «2 —», двоеточие, короткие и во множественном числе', () => {
        expect(
            fiveKShape(
                '1) КЛИЕНТ — ✓ юрист',
                '**КОЛЛЕГИ** — не выяснено',
                'КОНКУРЕНТ ‒ не выяснено',
                '2 — КОМПАНИЯ — не выяснено',
                'КРИТЕРИИ — не выяснено',
                '- **КРИТЕРИИ ВЫБОРА:** не выяснено',
                'КОНКУРЕНТЫ − ✗',
                'КОЛЛЕГИ - не выяснено',
                'КОЛЛЕГИ (кто ещё будет работать) — не выяснено',
                'какой-то текст',
            ),
        ).toEqual([
            'item/client/done',
            'item/colleagues/missed',
            'item/competitor/missed',
            'item/company/missed',
            'item/criteria/missed',
            'item/criteria/missed',
            'item/competitor/missed',
            'item/colleagues/missed',
            'item/colleagues/missed',
            'other/-/unknown',
        ]);
        expect(hvostShape('Желание: ✓', 'Что предложили: ✓')).toEqual([
            'item/desire/done',
            'item/offered/done',
        ]);
    });

    it('прежние названия «Хвоста»: однозначные — к блоку, «Кто будет работать» и «Цена комплекта» — без блока', () => {
        expect(
            hvostShape(
                '1. Вопросы ценности ✗ не выявлены задачи',
                '2. Кто будет работать — ✓ главбух',
                '3. Цена комплекта — назвали',
                '4. Механизм решения — ✗ не выяснен',
                '5. Договорённость о КП и дате — ✓ созвон 05.12',
            ),
        ).toEqual([
            'item/desire/missed',
            'item/-/done',
            'item/-/unknown',
            'item/decisionProcess/missed',
            'item/decisionWay/done',
        ]);
    });

    it('несколько пунктов в одной строке: после «;» и точки — режутся на пункты; через запятую — прочий текст, других пунктов нет — пустой список', () => {
        expect(
            hvostShape(
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да; 2. ЧТО ПРЕДЛОЖИЛИ — ✗ нет',
                '3. РЕАКЦИЯ НА ЦЕНУ — ✓ спокойно',
            ),
        ).toEqual([
            'item/desire/done',
            'item/offered/missed',
            'item/priceReaction/done',
        ]);
        expect(
            fiveKShape(
                'КЛИЕНТ — юрист, КОМПАНИЯ — не выяснено, КОЛЛЕГИ — не выяснено',
            ),
        ).toEqual([]);
    });

    it.each([
        ['null', null],
        ['undefined', undefined],
        ['пустая строка', ''],
        ['одна строка без разделителя', 'коллеги не выяснены'],
        ['свободный текст', 'Клиент заинтересован, но цену не обсуждали.'],
        ['только строка вывода', 'ИТОГ: 5К не закрыто'],
        [
            'не строка',
            { toString: () => 'КЛИЕНТ — юрист' } as unknown as string,
        ],
    ])('не распознано — пустой список: %s', (_title, text) => {
        expect(parseFiveKAnalysisLines(text)).toEqual([]);
    });

    it('выражения набора блоков собираются один раз', () => {
        expect(checklistLinePatterns(FIVE_K_TEXT_BLOCKS)).toBe(
            checklistLinePatterns(FIVE_K_TEXT_BLOCKS),
        );
    });
});
