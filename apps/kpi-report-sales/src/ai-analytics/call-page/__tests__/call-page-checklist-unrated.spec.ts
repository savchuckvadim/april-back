import { CALL_PAGE_FACT_LABELS } from '../call-page.const';
import {
    checklistFactsOf,
    fiveKFact,
    hvostFact,
    tonesOf,
} from './call-page-checklist-tones.fixture';

/**
 * Чек-лист с неоценённым итогом (null) при тексте разбора — правило «связь
 * прервалась»: строка «не оценён» остаётся, чтобы пункты до обрыва были
 * видны; без текста — строки нет, как раньше.
 */
const HVOST_CONNECTION_LOST = [
    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравился поиск по практике.',
    '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен комплект «Юрист».',
    '3. РЕАКЦИЯ НА ЦЕНУ — не дошли: связь прервалась.',
    '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась.',
    '5. ВЫХОД НА РЕШЕНИЕ — не дошли: связь прервалась.',
    'ИТОГ: не оценён — связь прервалась.',
].join('\n');

const UNRATED_TONES = [
    'neutral',
    'good',
    'good',
    'neutral',
    'neutral',
    'neutral',
    'neutral',
];

const checklistLabels = (payload: Record<string, unknown>): string[] =>
    checklistFactsOf(payload)
        .map(fact => fact.label)
        .filter(label => label.startsWith('Чек-лист'));

describe('страница звонка: чек-лист с неоценённым итогом', () => {
    it('итога нет и текста нет (или он пустой) — строки нет', () => {
        expect(checklistLabels({ hvostDone: null, fiveKDone: null })).toEqual(
            [],
        );
        expect(
            checklistLabels({
                hvostDone: null,
                hvostAnalysis: '   ',
                fiveKAnalysis: '',
            }),
        ).toEqual([]);
    });

    it('итога нет, текст есть — «не оценён» нейтрально: ✓-пункты зелёные, «не дошли» и ИТОГ — нейтрально', () => {
        const fact = hvostFact({
            hvostDone: null,
            hvostAnalysis: HVOST_CONNECTION_LOST,
            hvostSteps: {
                desire: true,
                offered: true,
                priceReaction: null,
                decisionProcess: null,
                decisionWay: null,
            },
        });
        expect(fact).toMatchObject({
            label: CALL_PAGE_FACT_LABELS.hvost,
            value: `не оценён.\n${HVOST_CONNECTION_LOST}`,
            tone: 'neutral',
        });
        expect(fact.lines).toEqual(
            ['не оценён.', ...HVOST_CONNECTION_LOST.split('\n')].map(
                (text, index) => ({ text, tone: UNRATED_TONES[index] }),
            ),
        );
    });

    it('итога нет, разбор без ответов по пунктам — окраска по тексту та же', () => {
        const fact = hvostFact({
            hvostDone: null,
            hvostAnalysis: HVOST_CONNECTION_LOST,
        });
        expect(tonesOf(fact)).toEqual(UNRATED_TONES);
    });

    it('5К без итога: одна строка текста — через точку, пункты по ответам', () => {
        const single = fiveKFact({
            fiveKDone: null,
            fiveKAnalysis: 'КОЛЛЕГИ — не дошли: связь прервалась.',
        });
        expect(single).toMatchObject({
            value: 'не оценён. КОЛЛЕГИ — не дошли: связь прервалась.',
            tone: 'neutral',
        });
        expect(tonesOf(single)).toEqual(['neutral', 'neutral']);
        const fact = fiveKFact({
            fiveKDone: null,
            fiveKAnalysis:
                'КЛИЕНТ — юрист\nКОЛЛЕГИ — не дошли: связь прервалась.',
            fiveKItems: { client: true, colleagues: null },
        });
        expect(tonesOf(fact)).toEqual(['neutral', 'good', 'neutral']);
    });

    it.each([
        ['звонок по решению', 'decision'],
        ['холодный', 'cold'],
        ['тип не определён', null],
    ])(
        'тип без чек-листов (%s): итога нет, текст есть — строки нет',
        (_title, callType) => {
            expect(
                checklistLabels({
                    callType,
                    hvostDone: null,
                    hvostAnalysis: HVOST_CONNECTION_LOST,
                    fiveKDone: null,
                    fiveKAnalysis: 'КОЛЛЕГИ — не дошли: связь прервалась.',
                }),
            ).toEqual([]);
        },
    );
});
