import {
    AUTO_EVENT_TAG_CODE,
    AUTO_EVENT_TAGS,
    droppedSaleSources,
    EVENT_TAG_LIMITS,
    EVENT_TAG_SALE_TYPE,
    eventSignTags,
    eventTagAppliesTo,
    eventTagTitles,
    isAutoEventTagCode,
    isEventSignTag,
    isEventTagCode,
    isMalformedTagCodes,
    isSaleSourceTag,
    parseEventTags,
    pickSaleSources,
    saleSourceTags,
    toTagCodes,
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

describe('каталог признаков событий: источники продажи (псевдотип sale)', () => {
    const lawForum = {
        code: 'law_forum',
        title: 'Юрфорум',
        types: ['presentation', EVENT_TAG_SALE_TYPE],
    };
    const xo = { code: 'sale_src_xo', title: 'ХО', types: ['sale'] };
    const site = { code: 'sale_src_site', title: 'Сайт', types: ['sale'] };
    const vip = { code: 'vip', title: 'VIP', types: [] };
    const catalog = [lawForum, vip, xo, site];

    it('sale сохраняется разбором как обычный тип — админка его не срежет', () => {
        expect(parseEventTags(JSON.stringify(catalog))).toEqual(catalog);
    });

    it('источник — с sale в types; признак — пустые types или настоящий тип', () => {
        expect(saleSourceTags(catalog).map(tag => tag.code)).toEqual([
            'law_forum',
            'sale_src_xo',
            'sale_src_site',
        ]);
        expect(eventSignTags(catalog).map(tag => tag.code)).toEqual([
            'law_forum',
            'vip',
        ]);
        expect(isSaleSourceTag(lawForum)).toBe(true);
        expect(isEventSignTag(lawForum)).toBe(true);
        expect(isEventSignTag(xo)).toBe(false);
        expect(isSaleSourceTag(vip)).toBe(false);
    });

    it('чистый источник ни к одному событию не подходит, двойная роль — к своему', () => {
        for (const type of ['xo', 'warm', 'presentation', 'hot', null]) {
            expect(eventTagAppliesTo(xo, type)).toBe(false);
        }
        expect(eventTagAppliesTo(lawForum, 'presentation')).toBe(true);
        expect(eventTagAppliesTo(lawForum, 'warm')).toBe(false);
    });

    it('выбор: все источники в порядке каталога, без повторов; прочее — в отброшенные', () => {
        const chosen = [
            'sale_src_site',
            'vip',
            'law_forum',
            'unknown',
            'sale_src_site',
        ];
        expect(pickSaleSources(catalog, chosen)).toEqual([
            'law_forum',
            'sale_src_site',
        ]);
        expect(droppedSaleSources(catalog, chosen)).toEqual(['vip', 'unknown']);
        expect(pickSaleSources(catalog, undefined)).toEqual([]);
        expect(droppedSaleSources(catalog, undefined)).toEqual([]);
    });

    it('присланное не списком строк — пусто, без исключения', () => {
        for (const raw of [5, 'sale_src_xo', { code: 'sale_src_xo' }, null]) {
            expect(toTagCodes(raw)).toEqual([]);
            expect(pickSaleSources(catalog, raw)).toEqual([]);
            expect(droppedSaleSources(catalog, raw)).toEqual([]);
        }
        expect(toTagCodes(['sale_src_xo', 5, null])).toEqual(['sale_src_xo']);
        expect(isMalformedTagCodes(['sale_src_xo', 5])).toBe(true);
        expect(isMalformedTagCodes('sale_src_xo')).toBe(true);
        expect(isMalformedTagCodes(['sale_src_xo'])).toBe(false);
        expect(isMalformedTagCodes(undefined)).toBe(false);
    });

    it('предел один на весь каталог — 30 записей', () => {
        const many = Array.from(
            { length: EVENT_TAG_LIMITS.entries + 3 },
            (_, i) => ({ code: `s${i}`, title: `S${i}`, types: ['sale'] }),
        );
        expect(parseEventTags(many)).toHaveLength(EVENT_TAG_LIMITS.entries);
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
