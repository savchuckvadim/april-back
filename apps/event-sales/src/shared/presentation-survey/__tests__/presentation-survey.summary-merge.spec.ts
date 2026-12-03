import {
    EMPTY_STORED_PRESENTATION_SURVEY,
    normalizePresentationSurvey,
    RawPresentationSurveyValues,
    readStoredPresentationSurvey,
    StoredPresentationSurvey,
    withPresentationSurveySummaries,
} from '..';

/**
 * Сводка, которую собирает бэк, ОБЪЕДИНЯЕТСЯ с тем, что уже лежит на
 * карточке. Иначе повторный отчёт с пропущенными пунктами или тестовый
 * запрос с одним пунктом перезаписали бы полную сводку на лиде, сделках,
 * компании, контакте, заявке и в смартах неполной.
 */
const merged = (
    raw: RawPresentationSurveyValues,
    stored: Partial<StoredPresentationSurvey>,
) =>
    withPresentationSurveySummaries(normalizePresentationSurvey(raw), () => ({
        ...EMPTY_STORED_PRESENTATION_SURVEY,
        ...stored,
    }));

/** Полный прошлый отчёт, сохранённый детальными полями. */
const STORED_ANSWERS = new Map<string, string>([
    ['op_pres_interlocutor_post', 'Главный бухгалтер'],
    ['op_5k_competitor', 'Консультант'],
    ['op_xvost_desire', 'Хочу'],
    ['op_xvost_offered', 'Проф'],
    ['op_xvost_price_reaction', 'Дорого'],
    ['op_xvost_decision_process', 'Директор'],
    ['op_xvost_decision_way', 'Созвон'],
    ['op_pres_company_plan', 'Отправить КП'],
]);

describe('сводки: объединение с сохранёнными ответами', () => {
    it('повторный отчёт без необязательных пунктов — они берутся с карточки', () => {
        const values = merged(
            {
                talk: {
                    op_xvost_desire: 'Не хочу',
                    op_xvost_decision_way: 'Перезвонить в январе',
                },
            },
            { answers: STORED_ANSWERS },
        );

        expect(values.xvost).toBe(
            [
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
                'С КАКОЙ СИСТЕМОЙ РАБОТАЕТ: Консультант',
                // Ответы ЭТОГО отчёта побеждают по своему коду.
                'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Не хочу',
                'КОМПЛЕКТ И ЦЕНА: Проф',
                'РЕАКЦИЯ НА ЦЕНУ: Дорого',
                'КТО И КАК ПРИНИМАЕТ РЕШЕНИЕ: Директор',
                'О ЧЁМ ДОГОВОРИЛИСЬ: Перезвонить в январе',
                'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
            ].join('\n'),
        );
    });

    /*
     * Сохранённых детальных полей нет (компания, где лежат только сводки),
     * а прежняя сводка есть: она не заменяется одной строкой. Блок того же
     * пункта заменяется на месте, новый дописывается в конец.
     */
    it('отчёт с одним пунктом не затирает прежнюю сводку', () => {
        const previous = [
            'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
            'О ЧЁМ ДОГОВОРИЛИСЬ: Созвон',
            'второй строкой — уточнение',
            'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
        ].join('\n');

        const values = merged(
            {
                talk: {
                    op_xvost_decision_way: 'Перезвонить в январе',
                    op_xvost_offered: 'Проф, 15 000',
                },
            },
            { xvost: previous },
        );

        expect(values.xvost).toBe(
            [
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
                'О ЧЁМ ДОГОВОРИЛИСЬ: Перезвонить в январе',
                'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
                'КОМПЛЕКТ И ЦЕНА: Проф, 15 000',
            ].join('\n'),
        );
    });

    it('«Пять К» с одним «Конкурентом» сохраняет прежние блоки', () => {
        const values = merged(
            { fiveK: { op_5k_competitor: 'Консультант до марта' } },
            {
                fiveKSummary:
                    'КЛИЕНТ: Кадры\nКОНКУРЕНТ: Контур\nКРИТЕРИИ ВЫБОРА: Цена',
            },
        );

        expect(values.fiveKSummary).toBe(
            'КЛИЕНТ: Кадры\nКОНКУРЕНТ: Консультант до марта\nКРИТЕРИИ ВЫБОРА: Цена',
        );
    });

    /*
     * Прежняя сводка от старого фрейма написана заголовками «Хвоста»
     * («ЧТО ПРЕДЛОЖИЛИ»), новая — заголовками отчёта («КОМПЛЕКТ И ЦЕНА»).
     * Пункт один — и блок заменяется один, без дубля.
     */
    it('заголовок прежнего состава узнаётся как тот же пункт', () => {
        const values = merged(
            { talk: { op_xvost_offered: 'Проф, 15 000' } },
            { xvost: 'ЧТО ПРЕДЛОЖИЛИ: Базовый\nРЕАКЦИЯ НА ЦЕНУ: Дорого' },
        );

        expect(values.xvost).toBe(
            'КОМПЛЕКТ И ЦЕНА: Проф, 15 000\nРЕАКЦИЯ НА ЦЕНУ: Дорого',
        );
    });

    it('сводка без узнаваемых заголовков остаётся, новое дописывается', () => {
        const values = merged(
            { talk: { op_pres_company_plan: 'Отправить КП' } },
            { xvost: 'Дожать по хвосту через неделю' },
        );

        expect(values.xvost).toBe(
            'Дожать по хвосту через неделю\nПЛАНЫ ПО КОМПАНИИ: Отправить КП',
        );
    });

    /*
     * «Не прислано» — отсутствие ключа, null, пустая строка и пробелы.
     * Пустая сводка от фрейма ничего не затирает: действует то же
     * объединение, что и без ключа.
     */
    it.each([
        ['ключа нет', undefined],
        ['null', null],
        ['пустая строка', ''],
        ['пробелы', '  \n '],
    ])('сводка фрейма «%s» → объединение, а не затирание', (_name, xvost) => {
        const values = merged(
            {
                xvost: xvost as string | undefined,
                talk: { op_xvost_desire: 'Не хочу' },
            },
            {
                xvost: 'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Хочу\nПЛАНЫ ПО КОМПАНИИ: КП',
            },
        );

        expect(values.xvost).toBe(
            'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Не хочу\nПЛАНЫ ПО КОМПАНИИ: КП',
        );
    });

    it('непустая сводка фрейма побеждает, карточки не читаются', () => {
        const loadStored = jest.fn(() => EMPTY_STORED_PRESENTATION_SURVEY);
        const values = withPresentationSurveySummaries(
            normalizePresentationSurvey({
                xvost: 'Сводка фрейма',
                fiveKSummary: 'Пять К фрейма',
                fiveK: { op_5k_client: 'Кадры' },
                talk: { op_xvost_desire: 'Хочу' },
            }),
            loadStored,
        );

        expect(values.xvost).toBe('Сводка фрейма');
        expect(values.fiveKSummary).toBe('Пять К фрейма');
        expect(loadStored).not.toHaveBeenCalled();
    });
});

/**
 * Что считается «сохранённым»: уже прочитанные строки лида, основной
 * сделки и компании, по слепку портала. Порядок — лид, затем сделка; у
 * сводок ещё и компания.
 */
describe('readStoredPresentationSurvey', () => {
    const portal = (missing: readonly string[] = []) => ({
        getEntityFieldByCode: (entity: string, code: string) =>
            missing.includes(`${entity}:${code}`)
                ? undefined
                : { bitrixId: code.toUpperCase() },
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId}`,
    });

    it('лид точнее сделки, пустое и пробелы не считаются ответом', () => {
        const stored = readStoredPresentationSurvey(portal() as never, {
            lead: {
                UF_CRM_OP_XVOST_DESIRE: ' Хочу ',
                UF_CRM_OP_PRES_COMPANY_PLAN: '   ',
            },
            baseDeal: {
                UF_CRM_OP_XVOST_DESIRE: 'со сделки',
                UF_CRM_OP_PRES_COMPANY_PLAN: 'План со сделки',
            },
            company: null,
        });

        expect(Object.fromEntries(stored.answers)).toEqual({
            op_xvost_desire: 'Хочу',
            op_pres_company_plan: 'План со сделки',
        });
    });

    it('сводки: лид → сделка → компания; детальных с компании не берём', () => {
        const stored = readStoredPresentationSurvey(portal() as never, {
            lead: null,
            baseDeal: null,
            company: {
                UF_CRM_OP_PRESENTATION_XVOST: 'Сводка компании',
                UF_CRM_OP_PRESENTATION_5K: 'Пять К компании',
                UF_CRM_OP_XVOST_DESIRE: 'на компании детальных нет',
            },
        });

        expect(stored.xvost).toBe('Сводка компании');
        expect(stored.fiveKSummary).toBe('Пять К компании');
        expect(stored.answers.size).toBe(0);
    });

    it('поле не установлено — источник молча пропускается', () => {
        const stored = readStoredPresentationSurvey(
            portal(['lead:op_xvost_desire']) as never,
            {
                lead: { UF_CRM_OP_XVOST_DESIRE: 'не прочитать' },
                baseDeal: null,
                company: null,
            },
        );

        expect(stored.answers.size).toBe(0);
    });
});
