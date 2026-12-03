import {
    buildPresentationFiveKSummary,
    buildPresentationReportSummary,
    normalizePresentationSurvey,
    PRESENTATION_SURVEY_VALUE_MAX_LENGTH,
    RawPresentationSurveyValues,
    withPresentationSurveySummaries,
} from '..';

/**
 * Сводки анкеты, когда фрейм их не прислал: компания, смарт ЗПР и лента
 * презентаций читают ТОЛЬКО сводки, и отчёт из восьми пунктов не должен
 * оставить их пустыми (или со сводкой прошлой презентации).
 */
const complete = (raw: RawPresentationSurveyValues) =>
    withPresentationSurveySummaries(normalizePresentationSurvey(raw));

const REPORT: RawPresentationSurveyValues = {
    fiveK: { op_5k_competitor: 'Консультант, до марта, 12 000 в месяц' },
    talk: {
        op_pres_interlocutor_post: 'Главный бухгалтер',
        op_xvost_desire: 'Хочу — что понравилось: судебная практика',
        op_xvost_offered: 'Проф, 15 000',
        op_xvost_price_reaction: 'Дорого, но обсуждаемо',
        op_xvost_decision_process: 'Решает директор после бухгалтера',
        op_xvost_decision_way: 'Созвон в пятницу',
        op_pres_company_plan: 'Отправить КП, дожать до конца месяца',
    },
};

describe('сводки анкеты из ответов', () => {
    it('«Хвост» — восемь пунктов отчёта по порядку, «С какой системой» вторым', () => {
        const values = complete(REPORT);

        expect(values.xvost).toBe(
            [
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
                'С КАКОЙ СИСТЕМОЙ РАБОТАЕТ: Консультант, до марта, 12 000 в месяц',
                'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Хочу — что понравилось: судебная практика',
                'КОМПЛЕКТ И ЦЕНА: Проф, 15 000',
                'РЕАКЦИЯ НА ЦЕНУ: Дорого, но обсуждаемо',
                'КТО И КАК ПРИНИМАЕТ РЕШЕНИЕ: Решает директор после бухгалтера',
                'О ЧЁМ ДОГОВОРИЛИСЬ: Созвон в пятницу',
                'ПЛАНЫ ПО КОМПАНИИ: Отправить КП, дожать до конца месяца',
            ].join('\n'),
        );
    });

    it('«Пять К» — из блока «Конкурент» (и прежних блоков, если пришли)', () => {
        expect(complete(REPORT).fiveKSummary).toBe(
            'КОНКУРЕНТ: Консультант, до марта, 12 000 в месяц',
        );
        expect(
            complete({
                fiveK: {
                    op_5k_client: 'Кадры',
                    op_5k_competitor: 'Консультант',
                },
            }).fiveKSummary,
        ).toBe('КЛИЕНТ: Кадры\nКОНКУРЕНТ: Консультант');
    });

    it('пропущенные пункты в сводку не попадают', () => {
        expect(
            complete({ talk: { op_pres_company_plan: 'Перезвонить' } }).xvost,
        ).toBe('ПЛАНЫ ПО КОМПАНИИ: Перезвонить');
    });

    /*
     * Старые сборки шлют сводки сами (собранные поверх уже записанных
     * ответов) — их сводка точнее и обязана победить.
     */
    it('присланные сводки побеждают, состав не меняется', () => {
        const values = normalizePresentationSurvey({
            ...REPORT,
            xvost: 'Сводка фрейма',
            fiveKSummary: 'Пять К фрейма',
        });

        expect(withPresentationSurveySummaries(values)).toBe(values);
        expect(values.xvost).toBe('Сводка фрейма');
        expect(values.fiveKSummary).toBe('Пять К фрейма');
    });

    /*
     * Консервативно: ответов «Хвоста»/отчёта нет — его сводка не
     * собирается, даже если «Конкурент» прислан. Иначе отчёт только про
     * 5К затёр бы прежний «Хвост» строкой про систему конкурента.
     */
    it('нет ответов в `talk` — «Хвост» не собирается', () => {
        const values = complete({
            fiveK: { op_5k_competitor: 'Консультант' },
        });

        expect(values.xvost).toBeNull();
        expect(values.fiveKSummary).toBe('КОНКУРЕНТ: Консультант');
    });

    it('нет ответов в `fiveK` — «Пять К» не собирается', () => {
        const values = complete({ talk: { op_xvost_desire: 'Хочу' } });

        expect(values.fiveKSummary).toBeNull();
        expect(values.xvost).toBe('ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Хочу');
    });

    it.each([
        ['Не выяснил', 'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Не выяснил'],
        [
            'Не выяснил — почему: не дошли до вопроса',
            'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Не выяснил — почему: не дошли до вопроса',
        ],
    ])('«Желание» «%s» — в сводке понятным текстом', (desire, expected) => {
        expect(complete({ talk: { op_xvost_desire: desire } }).xvost).toBe(
            expected,
        );
    });

    it('пустая анкета — сводок нет, объект тот же', () => {
        const values = normalizePresentationSurvey();

        expect(withPresentationSurveySummaries(values)).toBe(values);
        expect(values.xvost).toBeNull();
        expect(values.fiveKSummary).toBeNull();
    });

    it('сводка обрезается по общему лимиту ответа', () => {
        const long = 'я'.repeat(PRESENTATION_SURVEY_VALUE_MAX_LENGTH);
        const summary = buildPresentationReportSummary(
            new Map([
                ['op_xvost_desire', long],
                ['op_xvost_offered', long],
            ]),
        );

        expect(summary).toHaveLength(PRESENTATION_SURVEY_VALUE_MAX_LENGTH);
    });

    it('без ответов строители сводок возвращают null', () => {
        expect(buildPresentationReportSummary(new Map())).toBeNull();
        expect(buildPresentationFiveKSummary(new Map())).toBeNull();
    });
});
