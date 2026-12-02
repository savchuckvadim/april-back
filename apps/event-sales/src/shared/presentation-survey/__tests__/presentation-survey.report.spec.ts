import {
    buildDesireAnswer,
    buildSurveyTemplateText,
    FIVE_K_TEMPLATES,
    normalizePresentationSurvey,
    parseDesireAnswer,
    PRESENTATION_DESIRE_CHOICES,
    PRESENTATION_REPORT_CODES,
    PRESENTATION_REPORT_TEMPLATES,
    PRESENTATION_SURVEY_FIVE_K_CODES,
    PRESENTATION_SURVEY_TALK_CODES,
    surveyTemplatesByCode,
    XVOST_TEMPLATES,
} from '..';

/**
 * «Отчёт о презентации» из восьми пунктов (02.12.2026) — состав, его связь
 * с whitelist провода и пункт «Желание» с переключателем «хочу / не хочу».
 */
describe('состав отчёта о презентации', () => {
    it('восемь пунктов в порядке клиента, коды — поля реестра', () => {
        expect(PRESENTATION_REPORT_CODES).toEqual([
            'op_pres_interlocutor_post',
            'op_5k_competitor',
            'op_xvost_desire',
            'op_xvost_offered',
            'op_xvost_price_reaction',
            'op_xvost_decision_process',
            'op_xvost_decision_way',
            'op_pres_company_plan',
        ]);
        expect(PRESENTATION_REPORT_TEMPLATES.map(item => item.title)).toEqual([
            'ДОЛЖНОСТЬ СОБЕСЕДНИКА',
            'С КАКОЙ СИСТЕМОЙ РАБОТАЕТ',
            'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ',
            'КОМПЛЕКТ И ЦЕНА',
            'РЕАКЦИЯ НА ЦЕНУ',
            'КТО И КАК ПРИНИМАЕТ РЕШЕНИЕ',
            'О ЧЁМ ДОГОВОРИЛИСЬ',
            'ПЛАНЫ ПО КОМПАНИИ',
        ]);
    });

    it('«С какой системой работает» — три подвопроса клиента', () => {
        expect(PRESENTATION_REPORT_TEMPLATES[1].questions).toEqual([
            'С какой системой работает сейчас',
            'До какого срока действует договор с другой СПС',
            'Сколько платят',
        ]);
    });

    /*
     * Каждый пункт обязан проходить whitelist провода: пункт, которого нет
     * ни в `fiveK`, ни в `talk`, отбрасывался бы молча — менеджер ответил,
     * а в карточке пусто.
     */
    it('каждый пункт принимает ровно один блок провода', () => {
        const fiveK = new Set<string>(PRESENTATION_SURVEY_FIVE_K_CODES);
        const talk = new Set<string>(PRESENTATION_SURVEY_TALK_CODES);
        for (const code of PRESENTATION_REPORT_CODES) {
            expect(Number(fiveK.has(code)) + Number(talk.has(code))).toBe(1);
        }
        expect(
            PRESENTATION_REPORT_CODES.filter(code => fiveK.has(code)),
        ).toEqual(['op_5k_competitor']);
    });

    it('коды уникальны, пустых заголовков и вопросов нет', () => {
        expect(new Set(PRESENTATION_REPORT_CODES).size).toBe(8);
        for (const item of PRESENTATION_REPORT_TEMPLATES) {
            expect(item.title.trim()).not.toBe('');
            expect(item.questions.length).toBeGreaterThan(0);
            for (const question of item.questions) {
                expect(question.trim()).not.toBe('');
            }
        }
    });

    /*
     * Прежний состав ЗАМОРОЖЕН: из него собирается задание модели, и
     * правка текста сменила бы его хэш и порвала серию оценок. Отпечатки
     * заданий проверяют свои спеки; здесь — что новый отчёт живёт отдельно
     * и прежние наборы не подменены.
     */
    it('прежний состав «5К/Хвост» не тронут и живёт отдельно', () => {
        expect(FIVE_K_TEMPLATES).toHaveLength(5);
        expect(XVOST_TEMPLATES).toHaveLength(5);
        expect(FIVE_K_TEMPLATES[3].questions).toEqual([
            'Кто из специалистов с какой СПС работает?',
            'До какого периода заключён договор?',
            'Сколько платите за СПС?',
            'Что из информационного наполнения, функционала хотели бы видеть в системе?',
        ]);
        expect(PRESENTATION_REPORT_TEMPLATES).not.toContain(
            FIVE_K_TEMPLATES[3],
        );
    });
});

describe('шаблоны поля: новый отчёт и прежний состав', () => {
    it('у прежних кодов два шаблона — сначала отчёт, затем прежний', () => {
        const templates = surveyTemplatesByCode('op_xvost_desire');
        expect(templates).toEqual([
            PRESENTATION_REPORT_TEMPLATES[2],
            XVOST_TEMPLATES[0],
        ]);
    });

    it('у новых кодов — только шаблон отчёта; у чужих — ничего', () => {
        expect(surveyTemplatesByCode('op_pres_company_plan')).toEqual([
            PRESENTATION_REPORT_TEMPLATES[7],
        ]);
        expect(surveyTemplatesByCode('op_presentation_xvost')).toEqual([]);
    });

    /*
     * «Нетронутое поле не пишется» — гарантия, что шаблон не затрёт чужой
     * ответ. С двумя шаблонами у поля она обязана работать для обоих.
     */
    it.each([
        ['новый шаблон', PRESENTATION_REPORT_TEMPLATES[1]],
        ['прежний шаблон', FIVE_K_TEMPLATES[3]],
    ])('нетронутый %s «Конкурента» не уходит в ответы', (_name, template) => {
        const values = normalizePresentationSurvey({
            fiveK: { op_5k_competitor: buildSurveyTemplateText(template) },
        });

        expect(values.fiveK.size).toBe(0);
    });

    it('тронутый новый шаблон уходит целиком, вместе с вопросами', () => {
        const value = `${buildSurveyTemplateText(
            PRESENTATION_REPORT_TEMPLATES[0],
        )}\nГлавный бухгалтер`;
        const values = normalizePresentationSurvey({
            talk: { op_pres_interlocutor_post: value },
        });

        expect(values.talk.get('op_pres_interlocutor_post')).toBe(value);
    });
});

describe('пункт «Желание»: хочу / не хочу и причина', () => {
    it('вопросы шаблона — это выбор и вопрос причины', () => {
        expect(PRESENTATION_REPORT_TEMPLATES[2].questions).toEqual([
            'Хочу — что понравилось',
            'Не хочу — чего не хватило',
        ]);
        expect(PRESENTATION_DESIRE_CHOICES.map(choice => choice.code)).toEqual([
            'want',
            'not_want',
        ]);
    });

    it.each([
        [
            'want',
            'судебная практика',
            'Хочу — что понравилось: судебная практика',
        ],
        ['not_want', ' нет кадров ', 'Не хочу — чего не хватило: нет кадров'],
        ['want', '   ', 'Хочу'],
        ['not_want', '', 'Не хочу'],
    ] as const)('выбор %s + «%s» → «%s»', (choice, reason, expected) => {
        expect(buildDesireAnswer(choice, reason)).toBe(expected);
    });

    it.each([
        ['want', 'судебная практика'],
        ['not_want', 'нет кадров'],
        ['want', ''],
        ['not_want', ''],
    ] as const)('разбор обратен сборке: %s / «%s»', (choice, reason) => {
        expect(parseDesireAnswer(buildDesireAnswer(choice, reason))).toEqual({
            choice,
            reason,
        });
    });

    it('выбор узнаётся без учёта регистра и с любым разделителем', () => {
        expect(parseDesireAnswer('хочу: понравились формы')).toEqual({
            choice: 'want',
            reason: 'понравились формы',
        });
        expect(parseDesireAnswer('НЕ ХОЧУ - дорого')).toEqual({
            choice: 'not_want',
            reason: 'дорого',
        });
    });

    /*
     * Ответ прежнего состава («Первое впечатление о системе…») или
     * свободный текст: решать за менеджера «хочет или нет» разбор не
     * вправе — переключатель остаётся невыставленным.
     */
    it.each([
        ['ответ прежнего состава', '1. Первое впечатление о системе\nхорошее'],
        ['слово-продолжение', 'Хочушки'],
        ['пусто', ''],
        ['не строка', null],
    ])('%s → без выбора', (_name, value) => {
        expect(parseDesireAnswer(value)).toBeNull();
    });
});
