import {
    FIVE_K_PACKED_ITEMS,
    fiveKFact,
    HVOST_PACKED_ITEMS,
    hvostFact,
    tonesOf,
} from './call-page-checklist-tones.fixture';

/**
 * Разбор чек-листа одной строкой (прод 08.12.2026): модель написала все
 * пункты «Хвоста» и 5К подряд, без переносов. Страница рисовала блок целиком
 * красным — цветом итога — при зелёных отметках внутри. Теперь каждый пункт —
 * своя строка своего цвета.
 */
const HVOST_PACKED = HVOST_PACKED_ITEMS.join(' ');
const FIVE_K_PACKED = FIVE_K_PACKED_ITEMS.join(' ');

describe('страница звонка: разбор чек-листа одной строкой', () => {
    it('«Хвост»: пункты своими строками и цветами, «частично» — жёлтое, ИТОГ — окраской блока', () => {
        const fact = hvostFact({ hvostAnalysis: HVOST_PACKED });
        expect(fact.lines).toEqual([
            { text: 'не выполнен.', tone: 'bad' },
            ...HVOST_PACKED_ITEMS.map((text, index) => ({
                text,
                tone: ['good', 'good', 'good', 'warn', 'bad', 'bad'][index],
            })),
        ]);
        expect(fact.tone).toBe('bad');
        expect(fact.value).toContain(HVOST_PACKED);
    });

    it('5К: «выяснено» — зелёное, «не выяснено» — красное', () => {
        const fact = fiveKFact({ fiveKAnalysis: FIVE_K_PACKED });
        expect(fact.lines.map(line => line.text)).toEqual([
            'не выполнен.',
            ...FIVE_K_PACKED_ITEMS,
        ]);
        expect(tonesOf(fact)).toEqual([
            'bad',
            'good',
            'good',
            'bad',
            'good',
            'bad',
        ]);
    });

    it('5К после переразбора: пункты через «;» без отметок — нейтрально, «не выяснено» — красное; с ответами по пунктам — по ответам', () => {
        const fiveKAnalysis =
            'КЛИЕНТ — задачи по закупкам, интерес к сервису «Фаст-кейс»; ' +
            'КОМПАНИЯ — бюджетная библиотека, решение принимает руководство; ' +
            'КОЛЛЕГИ — не выяснено (нет контактов бухгалтера или юриста; ' +
            'КОНКУРЕНТ — Консультант Плюс (бесплатный доступ для библиотеки); ' +
            'КРИТЕРИИ ВЫБОРА — не выяснено.';
        expect(tonesOf(fiveKFact({ fiveKAnalysis }))).toEqual([
            'bad',
            'neutral',
            'neutral',
            'bad',
            'neutral',
            'bad',
        ]);
        expect(
            tonesOf(
                fiveKFact({
                    fiveKAnalysis,
                    fiveKItems: {
                        client: true,
                        company: true,
                        colleagues: false,
                        competitor: true,
                        criteria: false,
                    },
                }),
            ),
        ).toEqual(['bad', 'good', 'good', 'bad', 'good', 'bad']);
    });

    it('одной строкой и по строкам — одна и та же окраска', () => {
        expect(tonesOf(hvostFact({ hvostAnalysis: HVOST_PACKED }))).toEqual(
            tonesOf(
                hvostFact({ hvostAnalysis: HVOST_PACKED_ITEMS.join('\n') }),
            ),
        );
        expect(tonesOf(fiveKFact({ fiveKAnalysis: FIVE_K_PACKED }))).toEqual(
            tonesOf(
                fiveKFact({ fiveKAnalysis: FIVE_K_PACKED_ITEMS.join('\n') }),
            ),
        );
    });

    it.each([
        ['ответ «да»', true],
        ['ответ «нет»', false],
        ['ответа нет', null],
    ])(
        '«частично» в тексте пункта — жёлтое при любом ответе на блок: %s',
        (_title, decisionProcess) => {
            const fact = hvostFact({
                hvostAnalysis: HVOST_PACKED,
                hvostSteps: {
                    desire: true,
                    offered: true,
                    priceReaction: true,
                    decisionProcess,
                    decisionWay: false,
                },
            });
            expect(tonesOf(fact)).toEqual([
                'bad',
                'good',
                'good',
                'good',
                'warn',
                'bad',
                'bad',
            ]);
        },
    );

    it('ответы по пунктам 5К: «выяснено» при ответе «нет» — нейтрально, при «да» — зелёное', () => {
        const fact = fiveKFact({
            fiveKAnalysis: FIVE_K_PACKED,
            fiveKItems: {
                client: true,
                company: false,
                colleagues: false,
                competitor: true,
                criteria: false,
            },
        });
        expect(tonesOf(fact)).toEqual([
            'bad',
            'good',
            'neutral',
            'bad',
            'good',
            'bad',
        ]);
    });
});
