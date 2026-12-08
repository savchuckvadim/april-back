import {
    normalizeFiveKAnalysisText,
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
} from '../index';
import { fiveKShape, hvostShape, shapeOf } from './checklist-lines.fixture';

/** Разбор «Хвоста» с прода (03.12.2026): всё было красным. */
const HVOST_PROD = [
    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✗ не задан вопрос о впечатлениях.',
    '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ.',
    '3. РЕАКЦИЯ НА ЦЕНУ — ✗ цена не озвучена и реакция не получена.',
    '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✗ не проработан детально.',
    '5. ВЫХОД НА РЕШЕНИЕ — ✗ не состоялся из-за обрыва связи.',
    'ИТОГ: Хвост не пройден, инициатива потеряна.',
];

describe('parseChecklistLines: результат пункта по тексту', () => {
    it('«Хвост» с прода: пункты по отметкам и ключам, ИТОГ — строка вывода', () => {
        const lines = parseHvostAnalysisLines(HVOST_PROD.join('\n'));
        expect(lines.map(line => line.text)).toEqual(HVOST_PROD);
        expect(shapeOf(lines)).toEqual([
            'item/desire/missed',
            'item/offered/done',
            'item/priceReaction/missed',
            'item/decisionProcess/missed',
            // «из-за обрыва связи» без «не дошли» — решает отметка.
            'item/decisionWay/missed',
            'summary/-/unknown',
        ]);
    });

    it('5К без отметок: название и текст — ещё не «выполнен», отказы вне словаря — по тексту не понять', () => {
        expect(
            fiveKShape(
                'КЛИЕНТ — главбух, ищет судебную практику;',
                'КОМПАНИЯ — не названа',
                'КОЛЛЕГИ — не упоминались',
                'КОНКУРЕНТ — не озвучен',
                'КРИТЕРИИ ВЫБОРА — не определены',
            ),
        ).toEqual([
            'item/client/unknown',
            'item/company/unknown',
            'item/colleagues/unknown',
            'item/competitor/unknown',
            'item/criteria/unknown',
        ]);
        expect(
            fiveKShape(
                'КЛИЕНТ — неясно',
                'КОМПАНИЯ — отсутствуют',
                'КОЛЛЕГИ — информации нет',
                'КОНКУРЕНТ — менеджер не спросил о коллегах',
            ),
        ).toEqual([
            'item/client/unknown',
            'item/company/unknown',
            'item/colleagues/unknown',
            'item/competitor/unknown',
        ]);
    });

    it('словарь отказов: пустое значение, «не выяснено», «нет данных», «не выявлено» — не выполнен', () => {
        expect(
            fiveKShape(
                'КЛИЕНТ —',
                'КОМПАНИЯ: нет данных',
                'КОЛЛЕГИ — не выяснено;',
                'КОНКУРЕНТЫ — неизвестно',
                'КРИТЕРИИ ВЫБОРА — не выявлены',
            ),
        ).toEqual([
            'item/client/missed',
            'item/company/missed',
            'item/colleagues/missed',
            'item/competitor/missed',
            'item/criteria/missed',
        ]);
    });

    it('отметки ✓ ✔ ☑ ✅ и ✗ ✘ ✕ ✖️ ❌ × ☒ ❎ — в начале значения и в конце строки', () => {
        const results = hvostShape(
            '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✔ понравилось',
            '2. ЧТО ПРЕДЛОЖИЛИ — ✅ комплект',
            '3. РЕАКЦИЯ НА ЦЕНУ — ☑ спокойно',
            '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✘ решает директор',
            '5. ВЫХОД НА РЕШЕНИЕ — ❌ без даты',
            '6. ЧТО ПРЕДЛОЖИЛИ — ✖️ ничего',
            '7. ЧТО ПРЕДЛОЖИЛИ — ✕ ничего',
            '8. ЧТО ПРЕДЛОЖИЛИ — × ничего',
            '9. ЧТО ПРЕДЛОЖИЛИ — ☒ ничего',
            '10. ЧТО ПРЕДЛОЖИЛИ — ❎ ничего',
            '11. РЕАКЦИЯ НА ЦЕНУ — приняли спокойно ✓',
            '12. ВЫХОД НА РЕШЕНИЕ — договорились без даты ✗.',
        ).map(row => row.split('/')[2]);
        expect(results).toEqual([
            ...Array<string>(3).fill('done'),
            ...Array<string>(7).fill('missed'),
            'done',
            'missed',
        ]);
    });

    it('латинская x и кириллическая Х — не отметки', () => {
        expect(
            hvostShape(
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — x впечатлений нет',
                '2. ЧТО ПРЕДЛОЖИЛИ — Х комплект',
            ),
        ).toEqual(['item/desire/unknown', 'item/offered/unknown']);
    });

    it('одно слово «да» / «нет» — по слову; запись словаря с True / False — так же', () => {
        expect(
            fiveKShape(
                'Клиент: да',
                'Компания: нет',
                'Коллеги: Нет.',
                'Конкурент: да, Консультант',
            ),
        ).toEqual([
            'item/client/done',
            'item/company/missed',
            'item/colleagues/missed',
            'item/competitor/unknown',
        ]);
        const text = normalizeFiveKAnalysisText(
            "{'client': True, 'company': False, 'colleagues': None}",
        );
        expect(text).toBe('Клиент: да\nКомпания: нет\nКоллеги: не выяснено');
        expect(fiveKShape(text ?? '')).toEqual([
            'item/client/done',
            'item/company/missed',
            'item/colleagues/missed',
        ]);
    });

    it('«не дошли», «неприменимо» без отметки — не оценивался; с отметкой — по отметке, кроме обрыва связи', () => {
        expect(
            hvostShape(
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — неприменимо',
                '2. ЧТО ПРЕДЛОЖИЛИ — не оценивалось',
                '3. РЕАКЦИЯ НА ЦЕНУ — ✗ не дошли до цены: менеджер не озвучил',
                '3. РЕАКЦИЯ НА ЦЕНУ — ✓ не потребовалось торговаться',
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✗ не дошли: связь прервалась',
                '5. ВЫХОД НА РЕШЕНИЕ — ✗ не дошёл: разговор прервался',
            ),
        ).toEqual([
            'item/desire/unrated',
            'item/offered/unrated',
            'item/priceReaction/missed',
            'item/priceReaction/done',
            'item/decisionProcess/unrated',
            'item/decisionWay/unrated',
        ]);
    });

    it('правило обрыва связи (feature/analysis-rules): «не дошли: связь прервалась.» — не оценивался', () => {
        expect(
            hvostShape(
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось',
                '5. ВЫХОД НА РЕШЕНИЕ — не дошли: связь прервалась.',
                'ИТОГ: хвост не пройден.',
            ),
        ).toEqual([
            'item/desire/done',
            'item/decisionWay/unrated',
            'summary/-/unknown',
        ]);
        expect(
            fiveKShape(
                'КЛИЕНТ — юрист',
                'КРИТЕРИИ ВЫБОРА — не дошли: связь прервалась.',
            ),
        ).toEqual(['item/client/unknown', 'item/criteria/unrated']);
    });

    it('«частично» — частично; с отметкой решает отметка', () => {
        expect(
            fiveKShape(
                'КОНКУРЕНТ — частично: назвал систему',
                'КОЛЛЕГИ — ✗ частично',
            ),
        ).toEqual(['item/competitor/partial', 'item/colleagues/missed']);
    });

    it('«выяснено: …» — выполнен; «выяснено частично» — частично; «выяснены не все…» — по тексту не понять', () => {
        expect(
            fiveKShape(
                'КЛИЕНТ — выяснено: юрист',
                'КОМПАНИЯ — Выяснено.',
                'КОЛЛЕГИ — выяснено частично: только бухгалтер',
                'КОНКУРЕНТ — выяснены не все системы',
                'КРИТЕРИИ ВЫБОРА — не выяснено',
            ),
        ).toEqual([
            'item/client/done',
            'item/company/done',
            'item/colleagues/partial',
            'item/competitor/unknown',
            'item/criteria/missed',
        ]);
    });

    it('текст кода: ✓ / ✗ перед названием — по отметке, «— КОЛЛЕГИ» — не оценивался', () => {
        expect(
            fiveKShape(
                '✓ КЛИЕНТ',
                '✗ КОМПАНИЯ',
                '— КОЛЛЕГИ',
                '✓ КОНКУРЕНТ',
                '— КРИТЕРИИ ВЫБОРА',
            ),
        ).toEqual([
            'item/client/done',
            'item/company/missed',
            'item/colleagues/unrated',
            'item/competitor/done',
            'item/criteria/unrated',
        ]);
    });

    it('отметка в конце строки не перекрывает «не выяснено» и «не дошли» в начале; отметка в начале значения главнее', () => {
        expect(
            hvostShape(
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не выяснено, кто решает; бюджет ✓',
                // Отрицание не в начале значения — отметка в конце решает.
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — кто решает не выяснен, бюджет ✓',
                '3. РЕАКЦИЯ НА ЦЕНУ — не дошли до цены ✓',
                '3. РЕАКЦИЯ НА ЦЕНУ — ✓ спокойно, спросил про рассрочку ✗',
            ),
        ).toEqual([
            'item/decisionProcess/missed',
            'item/decisionProcess/done',
            'item/priceReaction/unrated',
            'item/priceReaction/done',
        ]);
        expect(
            fiveKShape('КОЛЛЕГИ — не выяснено, кто ещё работает; бухгалтер ✓'),
        ).toEqual(['item/colleagues/missed']);
    });

    it('явный вердикт текста: отметка, «да» / «нет», «не выяснено»; пусто, «не дошли», «частично» и прочее — без вердикта', () => {
        const verdicts = parseFiveKAnalysisLines(
            [
                'КЛИЕНТ — ✓ юрист',
                'КОМПАНИЯ — ООО «Ромашка» ✗',
                'КОЛЛЕГИ: да',
                'КОНКУРЕНТ: нет',
                'КРИТЕРИИ ВЫБОРА — не выяснено',
                'КЛИЕНТ — ✗ не дошли до ЛПР',
                'КЛИЕНТ —',
                '**КЛИЕНТ**',
                'КОМПАНИЯ — не дошли: связь прервалась.',
                'КОЛЛЕГИ — частично',
                'КОНКУРЕНТ — Консультант',
                'ИТОГ: не закрыто',
            ].join('\n'),
        ).map(line => line.verdict);
        expect(verdicts).toEqual([
            'done',
            'missed',
            'done',
            'missed',
            'missed',
            'missed',
            ...Array<null>(6).fill(null),
        ]);
    });
});
