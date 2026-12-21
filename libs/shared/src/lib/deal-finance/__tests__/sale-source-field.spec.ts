import {
    formatSaleSourceField,
    matchesSaleSourceFilter,
    parseSaleSourceField,
    SALE_SOURCE_FILTER_NONE,
    sameSaleSourceSet,
} from '../sale-source-field';

/**
 * Поле сделки «ОП Источник продажи»: одна строка кодов через запятую —
 * один формат на запись (event-sales) и чтение («Финансы»).
 */
describe('поле сделки «Источник продажи»', () => {
    it('коды → строка через запятую, без пробелов и повторов', () => {
        expect(
            formatSaleSourceField([
                'law_forum',
                ' sale_src_xo ',
                'law_forum',
                '',
            ]),
        ).toBe('law_forum,sale_src_xo');
    });

    it('нет кодов — пустая строка: поле очищается', () => {
        expect(formatSaleSourceField([])).toBe('');
    });

    it('строка → коды в порядке записи; пусто и мусор — пусто', () => {
        expect(
            parseSaleSourceField('law_forum, sale_src_xo,,law_forum'),
        ).toEqual(['law_forum', 'sale_src_xo']);
        expect(parseSaleSourceField('')).toEqual([]);
        expect(parseSaleSourceField(null)).toEqual([]);
        expect(parseSaleSourceField(false)).toEqual([]);
    });

    it('массив (поле заведено руками множественным) — тоже разбирается', () => {
        expect(parseSaleSourceField(['law_forum', 'sale_src_xo,a'])).toEqual([
            'law_forum',
            'sale_src_xo',
            'a',
        ]);
    });

    it('запись и чтение сходятся', () => {
        const codes = ['law_forum', 'sale_src_xo'];
        expect(parseSaleSourceField(formatSaleSourceField(codes))).toEqual(
            codes,
        );
    });
});

describe('фильтр «Финансов» по источникам', () => {
    it('ничего не выбрано — подходит любая продажа', () => {
        expect(matchesSaleSourceFilter([], [])).toBe(true);
        expect(matchesSaleSourceFilter(['sale_src_xo'], [])).toBe(true);
    });

    it('«любой из выбранных»: продажа с несколькими источниками входит в каждый', () => {
        const deal = ['law_forum', 'sale_src_xo'];
        expect(matchesSaleSourceFilter(deal, ['sale_src_xo'])).toBe(true);
        expect(matchesSaleSourceFilter(deal, ['law_forum'])).toBe(true);
        expect(matchesSaleSourceFilter(deal, ['sale_src_site'])).toBe(false);
    });

    it('«Не указан» — продажи без источника; вместе с источником — оба', () => {
        expect(matchesSaleSourceFilter([], [SALE_SOURCE_FILTER_NONE])).toBe(
            true,
        );
        expect(
            matchesSaleSourceFilter(['sale_src_xo'], [SALE_SOURCE_FILTER_NONE]),
        ).toBe(false);
        expect(matchesSaleSourceFilter([], ['sale_src_xo'])).toBe(false);
        expect(
            matchesSaleSourceFilter(
                [],
                ['sale_src_xo', SALE_SOURCE_FILTER_NONE],
            ),
        ).toBe(true);
    });

    it('набор источников сравнивается без учёта порядка, пробелов и повторов', () => {
        expect(
            sameSaleSourceSet(
                ['law_forum', 'sale_src_site'],
                ['sale_src_site', ' law_forum', 'law_forum'],
            ),
        ).toBe(true);
        expect(sameSaleSourceSet([], [])).toBe(true);
        expect(
            sameSaleSourceSet(['law_forum'], ['law_forum', 'sale_src_xo']),
        ).toBe(false);
        expect(sameSaleSourceSet(['law_forum'], ['sale_src_xo'])).toBe(false);
    });
});
