import {
    AUTO_EVENT_TAG_CODE,
    AUTO_EVENT_TAGS,
    EVENT_TAG_GROUP,
    EVENT_TAG_LIMITS,
    eventSignTags,
    eventTagAppliesTo,
    eventTagTitles,
    isAutoEventTagCode,
    isEventTagCode,
    isSaleSourceTag,
    parseEventTags,
    pickSaleSource,
    saleSourceTags,
} from '../lib/event-tags.const';

/**
 * Каталог признаков событий (`event_tags`): JSON из админки разбирается без
 * исключений — мусор отбрасывается, автоматические признаки в каталог не
 * попадают.
 */
describe('каталог признаков событий: разбор', () => {
    const lawForum = {
        code: 'law_forum',
        title: 'Юрфорум',
        types: ['presentation'],
        prefill: { entity: 'company', field: 'UF_CRM_1700000000' },
    };

    it('разбирает JSON-строку из админки', () => {
        expect(parseEventTags(JSON.stringify([lawForum]))).toEqual([lawForum]);
    });

    it('принимает уже разобранный массив', () => {
        expect(parseEventTags([lawForum])).toEqual([lawForum]);
    });

    it('пусто, битый JSON и не массив — пустой каталог', () => {
        expect(parseEventTags('')).toEqual([]);
        expect(parseEventTags('   ')).toEqual([]);
        expect(parseEventTags('[{')).toEqual([]);
        expect(parseEventTags('{"code":"x"}')).toEqual([]);
        expect(parseEventTags(null)).toEqual([]);
        expect(parseEventTags(42)).toEqual([]);
    });

    it('отбрасывает записи с негодным кодом или без названия', () => {
        const tags = parseEventTags([
            { code: 'Law', title: 'Заглавная' },
            { code: '1x', title: 'С цифры' },
            { code: 'with space', title: 'Пробел' },
            {
                code: 'x'.repeat(EVENT_TAG_LIMITS.codeLength + 1),
                title: 'Длинный',
            },
            { code: 'no_title', title: '  ' },
            { code: 'ok', title: 'Годный' },
        ]);
        expect(tags.map(tag => tag.code)).toEqual(['ok']);
    });

    it('без types — для всех типов; мусор в types отбрасывается', () => {
        const [tag] = parseEventTags([
            { code: 'a', title: 'A', types: ['xo', 5, '', 'bad code', 'xo'] },
        ]);
        expect(tag?.types).toEqual(['xo']);
        expect(parseEventTags([{ code: 'b', title: 'B' }])[0]?.types).toEqual(
            [],
        );
    });

    it('повтор кода — берётся первая запись', () => {
        const tags = parseEventTags([
            { code: 'a', title: 'Первая' },
            { code: 'a', title: 'Вторая' },
        ]);
        expect(tags).toEqual([{ code: 'a', title: 'Первая', types: [] }]);
    });

    it('автоматические признаки в каталог портала не попадают', () => {
        const tags = parseEventTags([
            { code: AUTO_EVENT_TAG_CODE.takenToWork, title: 'Руками' },
            { code: AUTO_EVENT_TAG_CODE.sentToDecision, title: 'Руками' },
        ]);
        expect(tags).toEqual([]);
    });

    it('предзаполнение: только компания и UF-поле; truthy — строками', () => {
        const [withTruthy, badEntity, badField] = parseEventTags([
            {
                code: 'a',
                title: 'A',
                prefill: {
                    entity: 'company',
                    field: 'UF_CRM_1',
                    truthy: [1, 'Y', ''],
                },
            },
            {
                code: 'b',
                title: 'B',
                prefill: { entity: 'deal', field: 'UF_CRM_1' },
            },
            {
                code: 'c',
                title: 'C',
                prefill: { entity: 'company', field: 'TITLE' },
            },
        ]);
        expect(withTruthy?.prefill).toEqual({
            entity: 'company',
            field: 'UF_CRM_1',
            truthy: ['1', 'Y'],
        });
        expect(badEntity?.prefill).toBeUndefined();
        expect(badField?.prefill).toBeUndefined();
    });

    it('записей не больше предела', () => {
        const many = Array.from(
            { length: EVENT_TAG_LIMITS.entries + 5 },
            (_, i) => ({ code: `t${i}`, title: `T${i}` }),
        );
        expect(parseEventTags(many)).toHaveLength(EVENT_TAG_LIMITS.entries);
    });
});

describe('каталог признаков событий: источники продажи', () => {
    const xo = {
        code: 'sale_src_xo',
        title: 'ХО',
        types: [],
        group: EVENT_TAG_GROUP.saleSource,
    };
    const site = {
        code: 'sale_src_site',
        title: 'Заявка с сайта',
        types: [],
        group: EVENT_TAG_GROUP.saleSource,
    };
    const lawForum = { code: 'law_forum', title: 'Юрфорум', types: [] };

    it('группа сохраняется при разборе — иначе админка срежет её при сохранении', () => {
        expect(parseEventTags(JSON.stringify([lawForum, xo]))).toEqual([
            lawForum,
            xo,
        ]);
    });

    it('у источника типы не действуют — всегда пусто', () => {
        const [tag] = parseEventTags([{ ...xo, types: ['presentation'] }]);
        expect(tag).toEqual(xo);
    });

    it('неизвестная группа — запись отброшена; пустая — обычный признак', () => {
        expect(
            parseEventTags([
                { code: 'a', title: 'A', group: 'other' },
                { code: 'b', title: 'B', group: '' },
                { code: 'c', title: 'C', group: null },
            ]),
        ).toEqual([
            { code: 'b', title: 'B', types: [] },
            { code: 'c', title: 'C', types: [] },
        ]);
    });

    it('предел у источников свой: признаки не вытесняют источники', () => {
        const signs = Array.from(
            { length: EVENT_TAG_LIMITS.entries + 2 },
            (_, i) => ({ code: `t${i}`, title: `T${i}` }),
        );
        const sources = Array.from(
            { length: EVENT_TAG_LIMITS.saleSources + 1 },
            (_, i) => ({ code: `s${i}`, title: `S${i}`, group: 'sale_source' }),
        );
        const catalog = parseEventTags([...signs, ...sources]);
        expect(eventSignTags(catalog)).toHaveLength(EVENT_TAG_LIMITS.entries);
        expect(saleSourceTags(catalog)).toHaveLength(
            EVENT_TAG_LIMITS.saleSources,
        );
    });

    it('признаки и источники разделяются; код уникален на весь каталог', () => {
        const catalog = parseEventTags([
            lawForum,
            xo,
            { ...site, code: 'law_forum' },
            site,
        ]);
        expect(eventSignTags(catalog).map(tag => tag.code)).toEqual([
            'law_forum',
        ]);
        expect(saleSourceTags(catalog).map(tag => tag.code)).toEqual([
            'sale_src_xo',
            'sale_src_site',
        ]);
        expect(isSaleSourceTag(xo)).toBe(true);
        expect(isSaleSourceTag(lawForum)).toBe(false);
    });

    it('выбор источника: первый по порядку каталога, лишние — в dropped', () => {
        const catalog = parseEventTags([xo, lawForum, site]);
        expect(
            pickSaleSource(
                ['sale_src_site', 'law_forum', 'sale_src_xo', 'unknown'],
                catalog,
            ),
        ).toEqual({ code: 'sale_src_xo', dropped: ['sale_src_site'] });
        expect(pickSaleSource(['law_forum'], catalog)).toEqual({
            code: null,
            dropped: [],
        });
        expect(pickSaleSource(undefined, catalog)).toEqual({
            code: null,
            dropped: [],
        });
    });

    it('названия источников — в общих названиях признаков (подколонки отчёта)', () => {
        expect(eventTagTitles(JSON.stringify([xo]))).toMatchObject({
            sale_src_xo: 'ХО',
        });
    });
});

describe('каталог признаков событий: применимость', () => {
    it('пустой список типов — признак для любого события', () => {
        const tag = { code: 'a', title: 'A', types: [] };
        expect(eventTagAppliesTo(tag, 'xo')).toBe(true);
        expect(eventTagAppliesTo(tag, null)).toBe(true);
    });

    it('с типами — только для перечисленных', () => {
        const tag = { code: 'a', title: 'A', types: ['presentation'] };
        expect(eventTagAppliesTo(tag, 'presentation')).toBe(true);
        expect(eventTagAppliesTo(tag, 'warm')).toBe(false);
        expect(eventTagAppliesTo(tag, null)).toBe(false);
    });

    it('«Взят в работу» и «На решение» — автоматические признаки с названиями', () => {
        expect(isAutoEventTagCode('taken_to_work')).toBe(true);
        expect(isAutoEventTagCode('sent_to_decision')).toBe(true);
        expect(isAutoEventTagCode('law_forum')).toBe(false);
        expect(AUTO_EVENT_TAGS).toEqual([
            { code: 'taken_to_work', title: 'Взят в работу' },
            { code: 'sent_to_decision', title: 'На решение' },
        ]);
    });
});

describe('каталог признаков событий: код признака и названия', () => {
    it('один строгий шаблон: без «__», без «_» на конце, с буквы, не длиннее предела', () => {
        expect(isEventTagCode('law_forum')).toBe(true);
        expect(isEventTagCode('a1_b2')).toBe(true);
        expect(isEventTagCode('a__b')).toBe(false);
        expect(isEventTagCode('tail_')).toBe(false);
        expect(isEventTagCode('_a')).toBe(false);
        expect(isEventTagCode('1a')).toBe(false);
        expect(isEventTagCode('Law')).toBe(false);
        expect(isEventTagCode('a'.repeat(EVENT_TAG_LIMITS.codeLength))).toBe(
            true,
        );
        expect(
            isEventTagCode('a'.repeat(EVENT_TAG_LIMITS.codeLength + 1)),
        ).toBe(false);
        expect(isEventTagCode(5)).toBe(false);
    });

    it('каталог не принимает коды, которые отчёт бы отбросил', () => {
        expect(
            parseEventTags([
                { code: 'a__b', title: 'A' },
                { code: 'tail_', title: 'T' },
                { code: 'ok', title: 'Ок' },
            ]).map(tag => tag.code),
        ).toEqual(['ok']);
    });

    it('названия: автоматические всегда, каталог добавляет свои, автоматические не перекрывает', () => {
        expect(
            eventTagTitles(
                JSON.stringify([
                    { code: 'law_forum', title: ' Юрфорум ', types: [] },
                    { code: 'taken_to_work', title: 'Взял в работу' },
                    { code: 'no_title' },
                    'мусор',
                ]),
            ),
        ).toEqual({
            law_forum: 'Юрфорум',
            taken_to_work: 'Взят в работу',
            sent_to_decision: 'На решение',
        });
    });

    it('пусто и битый JSON — только автоматические', () => {
        const auto = {
            taken_to_work: 'Взят в работу',
            sent_to_decision: 'На решение',
        };
        expect(eventTagTitles('')).toEqual(auto);
        expect(eventTagTitles('[')).toEqual(auto);
        expect(eventTagTitles(null)).toEqual(auto);
    });
});
