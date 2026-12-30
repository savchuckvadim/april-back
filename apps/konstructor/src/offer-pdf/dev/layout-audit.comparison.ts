import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import {
    compareComplects,
    type ComparisonSide,
    type ComparisonSideGroup,
} from '@app/konstructor/document-generate/infoblocks/utils/complect-comparison.util';
import type {
    IComparisonRenderData,
    IComparisonSideRenderData,
} from '@app/konstructor/offer-word/lib/comparison-render-data.util';

/**
 * Данные таблицы сравнения для аудита: наполнения собраны по образцу КП
 * «ГАРАНТ-Офис / ГАРАНТ-Юрист», пары блоков считает боевая функция.
 */

const T = INFOBLOCK_GROUP_TYPE;

const group = (
    type: INFOBLOCK_GROUP_TYPE,
    name: string,
    names: readonly string[],
): ComparisonSideGroup => ({
    type,
    name,
    blocks: names.map(item => ({ key: item, name: item })),
});

const NPA = 'Нормативно-правовые акты';
const LAW = 'Судебная практика';
const CONS = 'Консультационные материалы';
const FREE = 'Бесплатные блоки';
const ER = 'Энциклопедии решений';
const LT = 'Legal Tech';

const COMMON_NPA = [
    'Законодательство России',
    'Отраслевое законодательство России',
    'Международные договоры',
    'Проекты законов',
];
const COMMON_CONS = [
    'Большая библиотека бухгалтера и кадрового работника',
    'База знаний службы Правового консалтинга',
    'Энциклопедия. Формы правовых документов',
];
const COMMON_FREE = [
    'Архивы ГАРАНТа',
    'Большая домашняя правовая энциклопедия',
    'Библиотека научных публикаций',
    'Горячая линия правовой поддержки',
    'Индивидуальная новостная лента ПРАЙМ',
];

const office: ComparisonSide = {
    regions: ['Законодательство Иркутской области'],
    hasAllRegions: false,
    groups: [
        group(T.NPA, NPA, COMMON_NPA),
        group(T.LA, LAW, [
            'Судебная практика: приложение к консультационным блокам',
            'Практика Верховного Суда РФ',
        ]),
        group(T.CONS, CONS, [...COMMON_CONS, 'Книги издательства «Гарант»']),
        group(T.FREE, FREE, COMMON_FREE),
        group(T.ER, ER, [
            'Энциклопедия решений. Налоги и взносы',
            'Энциклопедия решений. Хозяйственные ситуации',
            'Энциклопедия решений. Трудовые отношения, кадры',
            'Энциклопедия решений. Проверки организаций и предпринимателей',
        ]),
        group(T.LT, LT, [
            'Конструктор правовых документов',
            'Сутяжник',
            'Интернет-семинары',
            'Программный продукт Искра (20 запросов в день)',
        ]),
    ],
};

const lawyer: ComparisonSide = {
    regions: [],
    hasAllRegions: false,
    groups: [
        group(T.NPA, NPA, COMMON_NPA),
        group(T.LA, LAW, [
            'Судебная практика: приложение к консультационным блокам',
            'Практика Верховного Суда РФ',
            'Практика арбитражных судов округов',
            'Практика судов общей юрисдикции',
        ]),
        group(T.CONS, CONS, [...COMMON_CONS, 'Большая библиотека юриста']),
        group(T.FREE, FREE, COMMON_FREE),
        group(T.ER, ER, [
            'Энциклопедия решений. Договоры и иные сделки',
            'Энциклопедия решений. Трудовые отношения, кадры',
        ]),
        group(T.LT, LT, ['Конструктор правовых документов', 'Сутяжник']),
    ],
};

/** Длинные наполнения: 45 общих блоков и по 40 своих у каждой стороны */
const longSide = (own: string): ComparisonSide => ({
    regions: Array.from(
        { length: 12 },
        (_, index) => `Законодательство региона № ${index + 1}`,
    ),
    hasAllRegions: false,
    groups: [
        group(
            T.NPA,
            NPA,
            Array.from(
                { length: 45 },
                (_, index) =>
                    `Общий блок № ${index + 1}: нормативные акты органов власти, документы ведомств и разъяснения`,
            ),
        ),
        group(
            T.CONS,
            CONS,
            Array.from(
                { length: 40 },
                (_, index) => `${own}: блок № ${index + 1}`,
            ),
        ),
    ],
});

const comparisonOf = (
    left: ComparisonSide,
    right: ComparisonSide,
    heads: readonly [IComparisonSideRenderData, IComparisonSideRenderData],
): IComparisonRenderData => ({
    Left: heads[0],
    Right: heads[1],
    ComparisonGroups: compareComplects(left, right).map(section => ({
        ComparisonGroupName: section.name,
        ComparisonRows: section.rows.map(row => ({
            LeftName: row.left ?? '',
            RightName: row.right ?? '',
            IsBoth: row.left !== null && row.right !== null,
            IsLeftOnly: row.right === null,
            IsRightOnly: row.left === null,
        })),
    })),
});

const head = (
    title: string,
    supplyName: string,
    sum = '',
    term = '',
): IComparisonSideRenderData => ({
    ComplectTitle: title,
    ComplectSupplyName: supplyName,
    ComplectSum: sum,
    ComplectTerm: term,
});

/** Офис против Юриста: общие блоки, отличия с обеих сторон, суммы */
export const officeAgainstLawyer = comparisonOf(office, lawyer, [
    head('ГАРАНТ-Офис', 'Интернет 1 ОД', '84000.00', '12 месяцев'),
    head('ГАРАНТ-Юрист', 'Интернет 1 ОД', '78000.00', '12 месяцев'),
]);

/** Таблица на несколько листов с длинными названиями комплектов, без сумм */
export const longComparison = comparisonOf(
    longSide('Только у первого'),
    longSide('Только у второго'),
    [
        head(
            'ГАРАНТ-Профессионал. Бухгалтерия и кадры + ГАРАНТ-Юрист с большой библиотекой',
            'Локальная сетевая версия на 5 одновременных доступов',
        ),
        head('ГАРАНТ-Предприятие PRO', ''),
    ],
);
