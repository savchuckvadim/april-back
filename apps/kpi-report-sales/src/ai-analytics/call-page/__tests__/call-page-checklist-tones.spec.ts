import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import { CALL_PAGE_FACT_LABELS } from '../call-page.const';
import type { CallPageFactDto } from '../dto/call-page-fact.dto';

/**
 * Строки «Чек-лист ХВОСТ» / «Чек-лист 5К» по пунктам (03.12.2026): каждый
 * пункт — своей окраской в `lines`, а `value`, `tone` и `items` — как раньше,
 * для прежнего показа блока одним цветом.
 */
const HVOST = [
    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✗ не задан вопрос о впечатлениях.',
    '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ и кратко упомянуты возможности ИСКРЫ.',
    '3. РЕАКЦИЯ НА ЦЕНУ — ✗ цена не озвучена и реакция не получена.',
    '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✗ не проработан детально, только заброшен вопрос о возможности приобретения.',
    '5. ВЫХОД НА РЕШЕНИЕ — ✗ не состоялся из-за обрыва связи.',
    'ИТОГ: Хвост не пройден, инициатива потеряна.',
].join('\n');

const FIVE_K = [
    'КЛИЕНТ — выявлены задачи: поиск тех. документации …; КЛИЕНТА интересуют ГОСТы и СНИПы.',
    'КОМПАНИЯ — ООО «Форма Лайф»; механизм принятия решения не ясен (клиент сказал: «как решение примут, тогда вот»);',
    'КОЛЛЕГИ — не выяснено;',
    'КОНКУРЕНТ — не выяснено;',
    'КРИТЕРИИ ВЫБОРА — не выяснено.',
].join('\n');

function factsOf(payload: Record<string, unknown>): CallPageFactDto[] {
    const view = readCallPageAnalysis({
        callType: 'presentation',
        outcome: 'advanced',
        ...payload,
    });
    if (view === null) throw new Error('разбор не прочитан');
    return buildCallPageFacts(view);
}

function factOf(
    payload: Record<string, unknown>,
    label: string,
): CallPageFactDto {
    const found = factsOf(payload).find(fact => fact.label === label);
    if (found === undefined) throw new Error(`нет строки «${label}»`);
    return found;
}

const tonesOf = (fact: CallPageFactDto): string[] =>
    fact.lines.map(line => line.tone);

describe('страница звонка: пункты чек-листов своей окраской', () => {
    it('«Хвост» с прода: итог и ИТОГ — окраской блока, пункты — bad, good, bad, bad, bad', () => {
        const fact = factOf(
            { hvostDone: false, hvostAnalysis: HVOST },
            CALL_PAGE_FACT_LABELS.hvost,
        );

        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            ...HVOST.split('\n').map((text, index) => ({
                text,
                tone: ['bad', 'good', 'bad', 'bad', 'bad', 'bad'][index],
            })),
        ]);
    });

    it('«Хвост»: value, tone и items не изменились', () => {
        const fact = factOf(
            { hvostDone: false, hvostAnalysis: HVOST },
            CALL_PAGE_FACT_LABELS.hvost,
        );

        expect(fact).toMatchObject({
            value: `не выполнен.\n${HVOST}`,
            tone: 'bad',
            highlightId: null,
            items: [],
        });
    });

    it('5К с прода: пункты — good, good, bad, bad, bad; value и tone как раньше', () => {
        const fact = factOf(
            { fiveKDone: false, fiveKAnalysis: FIVE_K },
            CALL_PAGE_FACT_LABELS.fiveK,
        );

        expect(tonesOf(fact)).toEqual([
            'bad',
            'good',
            'good',
            'bad',
            'bad',
            'bad',
        ]);
        expect(fact.lines.map(line => line.text)).toEqual([
            'не выполнен.',
            ...FIVE_K.split('\n'),
        ]);
        expect(fact).toMatchObject({
            value: `не выполнен.\n${FIVE_K}`,
            tone: 'bad',
        });
    });

    it('пройденный блок — итог и строки без своего результата зелёные', () => {
        const fact = factOf(
            {
                hvostDone: true,
                hvostAnalysis:
                    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да\nИТОГ: хвост пройден',
            },
            CALL_PAGE_FACT_LABELS.hvost,
        );
        expect(fact.lines).toEqual([
            { text: 'выполнен.', tone: 'good' },
            { text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да', tone: 'good' },
            { text: 'ИТОГ: хвост пройден', tone: 'good' },
        ]);
    });

    it('«не дошли: связь прервалась» — нейтрально, частично — warn', () => {
        const fact = factOf(
            {
                fiveKDone: false,
                fiveKAnalysis: [
                    'КЛИЕНТ — юрист',
                    'КОМПАНИЯ — частично: только название',
                    'КОЛЛЕГИ — не дошли: связь прервалась',
                ].join('\n'),
            },
            CALL_PAGE_FACT_LABELS.fiveK,
        );
        expect(tonesOf(fact)).toEqual(['bad', 'good', 'warn', 'neutral']);
    });

    it('запись словаря — строки «Клиент: …» по пунктам', () => {
        const fact = factOf(
            {
                fiveKDone: false,
                fiveKAnalysis: "{'client': 'Юрист;', 'company': None}",
            },
            CALL_PAGE_FACT_LABELS.fiveK,
        );
        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            { text: 'Клиент: Юрист', tone: 'good' },
            { text: 'Компания: не выяснено', tone: 'bad' },
        ]);
    });

    it('пункты не распознаны или разбора нет — lines пустой, value как раньше', () => {
        const free = factOf(
            { fiveKDone: false, fiveKAnalysis: 'коллеги не выяснены' },
            CALL_PAGE_FACT_LABELS.fiveK,
        );
        expect(free).toMatchObject({
            value: 'не выполнен. коллеги не выяснены',
            tone: 'bad',
            lines: [],
        });

        const bare = factOf({ hvostDone: true }, CALL_PAGE_FACT_LABELS.hvost);
        expect(bare).toMatchObject({ value: 'выполнен', lines: [] });
    });

    it('у остальных строк итогов lines пустой', () => {
        const facts = factsOf({
            hvostDone: false,
            hvostAnalysis: HVOST,
            fiveKDone: false,
            fiveKAnalysis: FIVE_K,
            needsFound: true,
            needs: ['отчётность'],
            reportComparison: 'В отчёте «хвост» отмечен, в разговоре — нет.',
        });
        const checklistLabels: string[] = [
            CALL_PAGE_FACT_LABELS.hvost,
            CALL_PAGE_FACT_LABELS.fiveK,
        ];
        const others = facts.filter(
            fact => !checklistLabels.includes(fact.label),
        );

        expect(others.length).toBeGreaterThan(2);
        expect(others.every(fact => fact.lines.length === 0)).toBe(true);
    });
});
