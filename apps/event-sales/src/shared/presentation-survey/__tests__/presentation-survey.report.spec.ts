import {
    buildDesireAnswer,
    buildSurveyTemplateText,
    FIVE_K_TEMPLATES,
    normalizePresentationSurvey,
    parseDesireAnswer,
    PRESENTATION_DESIRE_CHOICES,
    PRESENTATION_REPORT_NEW_FIELD_CODES,
    PRESENTATION_REPORT_POINT_CODES,
    PresentationDesireChoice,
    PRESENTATION_REPORT_TEMPLATES,
    PRESENTATION_SURVEY_FIVE_K_CODES,
    PRESENTATION_SURVEY_TALK_CODES,
    surveyTemplatesByCode,
    XVOST_TEMPLATES,
} from '..';

/**
 * «Отчёт о презентации» из восьми пунктов (02.12.2026) — состав, его связь
 * с whitelist провода и пункт «Желание» с переключателем «хочу / не хочу /
 * не выяснил».
 */
describe('состав отчёта о презентации', () => {
    it('восемь пунктов в порядке клиента, коды — поля реестра', () => {
        expect(PRESENTATION_REPORT_POINT_CODES).toEqual([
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

    it('восемь пунктов отчёта включают оба пункта с новыми полями', () => {
        expect(PRESENTATION_REPORT_POINT_CODES).toHaveLength(8);
        expect(PRESENTATION_REPORT_NEW_FIELD_CODES).toHaveLength(2);
        expect(PRESENTATION_REPORT_POINT_CODES).toEqual(
            expect.arrayContaining([...PRESENTATION_REPORT_NEW_FIELD_CODES]),
        );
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
        for (const code of PRESENTATION_REPORT_POINT_CODES) {
            expect(Number(fiveK.has(code)) + Number(talk.has(code))).toBe(1);
        }
        expect(
            PRESENTATION_REPORT_POINT_CODES.filter(code => fiveK.has(code)),
        ).toEqual(['op_5k_competitor']);
    });

    it('коды уникальны, пустых заголовков и вопросов нет', () => {
        expect(new Set(PRESENTATION_REPORT_POINT_CODES).size).toBe(8);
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

describe('пункт «Желание»: хочу / не хочу / не выяснил и причина', () => {
    it('вопросы шаблона — это выбор и вопрос причины', () => {
        expect(PRESENTATION_REPORT_TEMPLATES[2].questions).toEqual([
            'Хочу — что понравилось',
            'Не хочу — чего не хватило',
            'Не выяснил — почему',
        ]);
        expect(PRESENTATION_DESIRE_CHOICES.map(choice => choice.code)).toEqual([
            'want',
            'not_want',
            'unknown',
        ]);
        expect(PRESENTATION_DESIRE_CHOICES.map(choice => choice.label)).toEqual(
            ['Хочу', 'Не хочу', 'Не выяснил'],
        );
    });

    it.each([
        [
            'want',
            'судебная практика',
            'Хочу — что понравилось: судебная практика',
        ],
        ['not_want', ' нет кадров ', 'Не хочу — чего не хватило: нет кадров'],
        [
            'unknown',
            ' не дошли до вопроса ',
            'Не выяснил — почему: не дошли до вопроса',
        ],
        ['want', '   ', 'Хочу'],
        ['not_want', '', 'Не хочу'],
        ['unknown', '', 'Не выяснил'],
        ['unknown', '  ', 'Не выяснил'],
    ] as const)('выбор %s + «%s» → «%s»', (choice, reason, expected) => {
        expect(buildDesireAnswer(choice, reason)).toBe(expected);
    });

    it.each([
        ['want', 'судебная практика'],
        ['not_want', 'нет кадров'],
        ['unknown', 'клиент торопился'],
        ['want', ''],
        ['not_want', ''],
        ['unknown', ''],
    ] as const)('разбор обратен сборке: %s / «%s»', (choice, reason) => {
        expect(parseDesireAnswer(buildDesireAnswer(choice, reason))).toEqual({
            choice,
            reason,
        });
    });

    /*
     * Третий выбор не сдвигает разбор прежних значений: поля, записанные
     * до 03.12 формой «Хочу / Не хочу», при повторном открытии читаются
     * ровно как раньше.
     */
    it.each([
        ['Хочу', { choice: 'want', reason: '' }],
        ['Не хочу', { choice: 'not_want', reason: '' }],
        [
            'Хочу — что понравилось: судебная практика',
            { choice: 'want', reason: 'судебная практика' },
        ],
        [
            'Не хочу — чего не хватило: нет кадров',
            { choice: 'not_want', reason: 'нет кадров' },
        ],
        ['Не выяснил', { choice: 'unknown', reason: '' }],
        [
            'Не выяснил — почему: не дошли до вопроса',
            { choice: 'unknown', reason: 'не дошли до вопроса' },
        ],
    ] as const)('«%s» разбирается в выбор', (value, expected) => {
        expect(parseDesireAnswer(value)).toEqual(expected);
    });

    it('многострочная причина и края пробелов разбираются целиком', () => {
        expect(
            parseDesireAnswer(
                '  Не хочу — чего не хватило: дорого\nнет кадровика  ',
            ),
        ).toEqual({ choice: 'not_want', reason: 'дорого\nнет кадровика' });
    });

    /*
     * Узнаются ТОЛЬКО формы сборки. Ответ прежнего состава и свободный
     * текст — это слова менеджера, а не выбор: «Хочу подумать» не значит
     * «хочу работать с Гарантом», и решать за менеджера разбор не вправе —
     * переключатель остаётся невыставленным, текст сохраняется как есть.
     */
    it.each([
        ['свободный текст «Хочу подумать»', 'Хочу подумать'],
        ['свободный текст «Не хочу сейчас»', 'Не хочу сейчас'],
        ['другой регистр', 'хочу'],
        ['свой разделитель', 'Хочу: понравились формы'],
        ['вопрос без двоеточия', 'Хочу — что понравилось'],
        ['ответ прежнего состава', '1. Первое впечатление о системе\nхорошее'],
        ['слово-продолжение', 'Хочушки'],
        ['свободный текст «Не выяснили бюджет»', 'Не выяснили бюджет'],
        ['вопрос «Не выяснил» без двоеточия', 'Не выяснил — почему'],
        ['«не выяснил» другим регистром', 'не выяснил'],
        ['пусто', ''],
        ['не строка', null],
    ])('%s → без выбора', (_name, value) => {
        expect(parseDesireAnswer(value)).toBeNull();
    });

    it('неизвестный выбор — ошибка, а не молчаливое «Хочу»', () => {
        expect(() =>
            buildDesireAnswer('maybe' as PresentationDesireChoice, 'подумать'),
        ).toThrow(RangeError);
    });

    /*
     * Старая сборка фрейма пишет в «Желание» свободный текст. Он доезжает
     * до карточки как есть: нормализация его не трогает, а разбор не
     * выдумывает из него выбор.
     */
    /*
     * «Не выяснил» — ответ, а не нетронутый шаблон: шаблон пункта теперь
     * из трёх вопросов, и сам выбор с ним не совпадает — значение уходит
     * в поле как есть.
     */
    it.each(['Не выяснил', 'Не выяснил — почему: не дошли до вопроса'])(
        '«%s» уходит в ответы как есть',
        value => {
            const values = normalizePresentationSurvey({
                talk: { op_xvost_desire: value },
            });

            expect(values.talk.get('op_xvost_desire')).toBe(value);
        },
    );

    it('«Хочу подумать» от старого фрейма проходит в поле без изменений', () => {
        const values = normalizePresentationSurvey({
            talk: { op_xvost_desire: 'Хочу подумать' },
        });

        expect(values.talk.get('op_xvost_desire')).toBe('Хочу подумать');
        expect(
            parseDesireAnswer(values.talk.get('op_xvost_desire')),
        ).toBeNull();
    });
});
