jest.mock('@react-pdf/renderer', () =>
    jest
        .requireActual<
            typeof import('./helpers/react-pdf.mock')
        >('./helpers/react-pdf.mock')
        .createReactPdfMock(),
);

import { createElement } from 'react';
import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import { officeAgainstLawyer } from '../dev/layout-audit.comparison';
import { OfferPdfDocumentModel } from '../model/offer-pdf-document.model';
import { OFFER_PDF_DEFAULT_SETTINGS } from '../model/offer-pdf-settings';
import { classicTemplate } from '../templates/classic/classic.template';
import { CLASSIC_THEME } from '../templates/classic/classic.theme';
import {
    hasInfoblocksToPrint,
    OfferInfoblocks,
} from '../templates/kit/infoblocks';
import {
    COMPARISON_LEGEND,
    COMPARISON_PRICE_TITLE,
    COMPARISON_TITLE,
} from '../templates/kit/infoblocks/comparison/comparison.util';
import { absentColor } from '../templates/kit/theme/theme-colors.util';
import type { OfferPdfTheme } from '../templates/kit/theme/offer-pdf-theme';
import { MONOCHROME_THEME } from '../templates/monochrome/monochrome.theme';
import {
    createOfferPdfModelFixture,
    createOfferRenderDataFixture,
} from './fixtures/offer-pdf-model.fixture';
import {
    expandHost,
    flattenHost,
    hostText,
    type HostNode,
} from './helpers/host-tree';
import { collectTexts } from './helpers/react-pdf.mock';

/**
 * Раздел «Сравнение комплектов»: таблица из двух колонок перед описанием
 * наполнения. Без ComplectsComparison документ печатается как раньше.
 */
type Data = OfferPdfDocumentModel['data'];

const dataWith = (
    ComplectsComparison: IComparisonRenderData | undefined,
    over: Partial<Data> = {},
): Data =>
    createOfferRenderDataFixture({
        ...(ComplectsComparison ? { ComplectsComparison } : {}),
        ...over,
    });

const modelWith = (data: Data): OfferPdfDocumentModel =>
    createOfferPdfModelFixture({
        settings: { ...OFFER_PDF_DEFAULT_SETTINGS },
        data,
    });

const treeOf = (data: Data, theme: OfferPdfTheme = CLASSIC_THEME): HostNode[] =>
    flattenHost(
        expandHost(
            createElement(OfferInfoblocks, { model: modelWith(data), theme }),
        ),
    );

/** Стиль узла: массив стилей сложен в один объект */
const styleOf = (node: HostNode): Record<string, unknown> => {
    const style = node.props.style as
        | Record<string, unknown>
        | Array<Record<string, unknown>>
        | undefined;
    return Array.isArray(style)
        ? style.reduce((merged, part) => ({ ...merged, ...part }), {})
        : (style ?? {});
};

/** Ячейки таблицы: половина ширины листа */
const cellsOf = (tree: HostNode[]): HostNode[] =>
    tree.filter(node => styleOf(node).width === '50%');

const comparisonOnly: IComparisonRenderData = {
    Left: {
        ComplectTitle: 'Комплект Альфа',
        ComplectSupplyName: 'Интернет 1 ОД',
        ComplectSum: '84000.00',
        ComplectTerm: '12 месяцев',
    },
    Right: {
        ComplectTitle: 'Комплект Бета',
        ComplectSupplyName: '',
        ComplectSum: '',
        ComplectTerm: '',
    },
    ComparisonGroups: [
        {
            ComparisonGroupName: 'Раздел таблицы',
            ComparisonRows: [
                {
                    LeftName: 'Общий блок',
                    RightName: 'Общий блок',
                    IsBoth: true,
                    IsLeftOnly: false,
                    IsRightOnly: false,
                },
                {
                    LeftName: 'Блок Альфы',
                    RightName: '',
                    IsBoth: false,
                    IsLeftOnly: true,
                    IsRightOnly: false,
                },
                {
                    LeftName: '',
                    RightName: 'Блок Беты',
                    IsBoth: false,
                    IsLeftOnly: false,
                    IsRightOnly: true,
                },
            ],
        },
    ],
};

const withoutSums = (data: IComparisonRenderData): IComparisonRenderData => ({
    ...data,
    Left: { ...data.Left, ComplectSum: '', ComplectTerm: '' },
    Right: { ...data.Right, ComplectSum: '', ComplectTerm: '' },
});

describe('таблица сравнения комплектов', () => {
    it('стоит перед описанием наполнения: заголовок, подпись, комплекты, разделы, стоимость', () => {
        const text = collectTexts(
            classicTemplate.render(modelWith(dataWith(officeAgainstLawyer))),
        ).join('\n');
        const marks = [
            COMPARISON_TITLE,
            COMPARISON_LEGEND,
            'ГАРАНТ-Офис',
            'ГАРАНТ-Юрист',
            'Судебная практика',
            'Legal Tech',
            '84000.00',
            '78000.00',
            'Информационное наполнение',
        ].map(mark => text.indexOf(mark));

        expect(marks.every(index => index >= 0)).toBe(true);
        expect([...marks].sort((a, b) => a - b)).toEqual(marks);
    });

    it('без ComplectsComparison документ прежний: ни заголовка, ни таблицы', () => {
        const text = collectTexts(
            classicTemplate.render(modelWith(dataWith(undefined))),
        ).join('\n');

        expect(text).not.toContain(COMPARISON_TITLE);
        expect(text).toContain('Информационное наполнение');
    });

    it('закрашена только ячейка, где блока нет: слева и справа', () => {
        const absent = absentColor(CLASSIC_THEME);
        const cells = cellsOf(treeOf(dataWith(comparisonOnly))).map(cell => ({
            text: hostText(cell),
            isAbsent: styleOf(cell).backgroundColor === absent,
        }));

        // две ячейки шапки, три строки раздела, строка «Стоимость»
        expect(cells).toEqual([
            { text: 'Комплект АльфаИнтернет 1 ОД', isAbsent: false },
            { text: 'Комплект Бета', isAbsent: false },
            { text: 'Общий блок', isAbsent: false },
            { text: 'Общий блок', isAbsent: false },
            { text: 'Блок Альфы', isAbsent: false },
            { text: '', isAbsent: true },
            { text: '', isAbsent: true },
            { text: 'Блок Беты', isAbsent: false },
            { text: '84000.00 руб. за 12 месяцев', isAbsent: false },
            { text: '', isAbsent: false },
        ]);
    });

    it('шапка с названиями комплектов повторяется на каждом листе таблицы', () => {
        const repeated = treeOf(dataWith(comparisonOnly)).filter(
            node => node.props.fixed === true,
        );

        expect(repeated).toHaveLength(1);
        expect(hostText(repeated[0])).toBe(
            'Комплект АльфаИнтернет 1 ОДКомплект Бета',
        );
        expect(repeated[0].props.wrap).toBe(false);
    });

    it('заголовок раздела неделим с первой строкой, остальные строки рвутся между собой', () => {
        const blocks = treeOf(dataWith(comparisonOnly)).filter(
            node =>
                node.props.wrap === false &&
                hostText(node).startsWith('Раздел таблицы'),
        );
        const [withFirstRow, titleOnly] = blocks.map(hostText);

        expect(withFirstRow).toBe('Раздел таблицыОбщий блокОбщий блок');
        expect(titleOnly).toBe('Раздел таблицы');
    });

    it('сумм нет — раздела «Стоимость» нет', () => {
        const text = treeOf(dataWith(withoutSums(comparisonOnly)))
            .map(hostText)
            .join('\n');

        expect(text).not.toContain(COMPARISON_PRICE_TITLE);
        expect(text).not.toContain('руб.');
    });

    it('разрывов листа внутри раздела нет: они заводят react-pdf в бесконечную разбивку', () => {
        const tree = treeOf(dataWith(officeAgainstLawyer));

        expect(tree.filter(node => node.props.break)).toHaveLength(0);
    });

    it('в стиле с серым листом ячейка без блока темнее листа и подложки', () => {
        const { paper, shade } = MONOCHROME_THEME.colors;
        const absent = absentColor(MONOCHROME_THEME);
        const brightness = (hex = '#FFFFFF'): number =>
            [1, 3, 5].reduce(
                (sum, at) => sum + parseInt(hex.slice(at, at + 2), 16),
                0,
            );

        expect(brightness(absent)).toBeLessThan(brightness(paper));
        expect(brightness(absent)).toBeLessThan(brightness(shade));
        const cells = cellsOf(
            treeOf(dataWith(comparisonOnly), MONOCHROME_THEME),
        );
        expect(
            cells.filter(cell => styleOf(cell).backgroundColor === absent),
        ).toHaveLength(2);
    });
});

describe('раздел наполнения печатается ради одной таблицы', () => {
    const empty: Partial<Data> = {
        infoblocksByGroups: [],
        ComplectSections: undefined,
        IsComplectsSeparate: undefined,
        AlternativeComplectSections: undefined,
        IsAlternativeComplects: undefined,
    };

    it('описаний нет, сравнение есть — раздел нужен, заголовка описаний нет', () => {
        const data = dataWith(comparisonOnly, empty);

        expect(hasInfoblocksToPrint(data)).toBe(true);
        const text = treeOf(data).map(hostText).join('\n');
        expect(text).toContain(COMPARISON_TITLE);
        expect(text).not.toContain('Информационное наполнение');
    });

    it('сравнение без строк за раздел не считается', () => {
        const data = dataWith(
            { ...comparisonOnly, ComparisonGroups: [] },
            empty,
        );

        expect(hasInfoblocksToPrint(data)).toBe(false);
        expect(treeOf(data)).toHaveLength(0);
    });
});
