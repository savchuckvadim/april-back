import {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    HeadingLevel,
    LineRuleType,
    Packer,
    PageNumber,
    Paragraph,
    ParagraphChild,
    IBorderOptions,
    Tab,
    Table,
    TableCell,
    TableLayoutType,
    TableRow,
    TabStopType,
    TextRun,
    VerticalAlign,
    WidthType,
} from 'docx';
import PizZip from 'pizzip';

/**
 * Word-шаблон отчёта о поставке («Отчёт о продаже»).
 *
 * Шаблон собирается кодом, а не рисуется в Word: так вёрстка воспроизводится,
 * а каждая метка гарантированно лежит в ОДНОМ фрагменте текста (иначе
 * docxtemplater её не найдёт). Синтаксис тот же, что у прежних шаблонов
 * (PhpWord): поле `${name}`, блок `${name}…${/name}`, строка таблицы
 * размножается по первой метке (`productNumber`, `contact_name`); перевод в
 * синтаксис docxtemplater делает `convertPhpWordTemplate`.
 *
 * Необязательные строки (в значении уже стоит своя подпись, пустое значение
 * не должно оставлять пустую строку) оформлены блоком: три абзаца
 * `${name}` / содержимое / `${/name}`. Пустое поле блок убирает целиком.
 */

/** Какой состав полей у шаблона. */
export type SupplyReportTemplateVariant = 'common' | 'april-garant';

/**
 * Метки, которых нет в портальном шаблоне april-garant. Общий шаблон их
 * выводит, портальный сохраняет прежний состав.
 */
export const COMMON_ONLY_TAGS = [
    'manager_tmc',
    'op_source_select',
    'region',
    'op_category',
    'op_client_type',
    'op_concurents',
    'supply_information',
] as const;

const FONT = 'Arial';
const COLOR_TEXT = '1A1A1A';
const COLOR_MUTED = '595959';
const COLOR_HAIRLINE = 'C8C8C8';
const COLOR_RULE = '404040';

/** Полуточки: 20 = 10 pt. */
const SIZE_BASE = 20;
const SIZE_SMALL = 18;
const SIZE_TINY = 14;

/** A4, поля 2 см; ширина текста 9638 twips. */
const PAGE = { width: 11906, height: 16838, margin: 1134 } as const;
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;

/** Колонка подписей у строк «поле — значение» (5 см). */
const LABEL_WIDTH = 2835;

type CellBorders = Partial<
    Record<'top' | 'bottom' | 'left' | 'right', IBorderOptions>
>;

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const HAIRLINE = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: COLOR_HAIRLINE,
};
const RULE = { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE };

/** Метка поля: `${name}` в одном фрагменте текста. */
const tag = (name: string): string => `$\{${name}}`;

const run = (
    text: string,
    options: { color?: string; size?: number; bold?: boolean } = {},
): TextRun =>
    new TextRun({
        text,
        font: FONT,
        size: options.size ?? SIZE_BASE,
        color: options.color ?? COLOR_TEXT,
        bold: options.bold,
    });

const tabRun = (): TextRun => new TextRun({ children: [new Tab()] });

/** Заголовок раздела: короткий, жирный, с тонкой линией снизу. */
const sectionHeading = (text: string): Paragraph =>
    new Paragraph({
        heading: HeadingLevel.HEADING_2,
        keepNext: true,
        keepLines: true,
        spacing: { before: 280, after: 120 },
        border: {
            bottom: { style: BorderStyle.SINGLE, size: 4, color: '8C8C8C' },
        },
        children: [run(text, { bold: true, size: 22 })],
    });

/** Подзаголовок внутри раздела (жирная строка). */
const subHeading = (text: string): Paragraph =>
    new Paragraph({
        keepNext: true,
        spacing: { before: 160, after: 60 },
        children: [run(text, { bold: true })],
    });

/** Абзац блока: служебный, виден только в шаблоне — готовый документ его не содержит. */
const blockMark = (text: string): Paragraph =>
    new Paragraph({
        spacing: { before: 0, after: 0 },
        children: [run(text, { size: SIZE_TINY, color: COLOR_MUTED })],
    });

/**
 * Необязательный блок: пока поле `name` пусто, три абзаца (метка, содержимое,
 * закрывающая метка) из документа исчезают вместе.
 */
const optionalBlock = (name: string, content: Paragraph[]): Paragraph[] => [
    blockMark(tag(name)),
    ...content,
    blockMark(tag(`/${name}`)),
];

const FIELD_PARAGRAPH = {
    tabStops: [{ type: TabStopType.LEFT, position: LABEL_WIDTH }],
    indent: { left: LABEL_WIDTH, hanging: LABEL_WIDTH },
    spacing: { before: 0, after: 70 },
    keepLines: true,
} as const;

/** Строка «подпись — значение»: значение выровнено по общей колонке. */
const fieldLine = (label: string, ...value: ParagraphChild[]): Paragraph =>
    new Paragraph({
        ...FIELD_PARAGRAPH,
        children: [run(label, { color: COLOR_MUTED }), tabRun(), ...value],
    });

/** Строка с одним полем. */
const field = (label: string, name: string): Paragraph =>
    fieldLine(label, run(tag(name)));

/** Строка без подписи: значение стоит в колонке значений, подпись внутри значения. */
const bareLine = (...value: ParagraphChild[]): Paragraph =>
    new Paragraph({
        ...FIELD_PARAGRAPH,
        children: [tabRun(), ...value],
    });

/** Поля ячейки; у крайних ячеек наружное поле нулевое: текст и линии таблицы встают вровень с текстом страницы. */
type CellEdge = 'first' | 'middle' | 'last';

const cellMargins = (edge: CellEdge, vertical: number) => ({
    top: vertical,
    bottom: vertical,
    left: edge === 'first' ? 0 : 80,
    right: edge === 'last' ? 0 : 80,
});

const bodyParagraph = (
    children: ParagraphChild[],
    alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT,
    keepNext = false,
): Paragraph =>
    new Paragraph({
        alignment,
        keepNext,
        spacing: { before: 0, after: 0 },
        children,
    });

const dxa = (size: number) => ({ size, type: WidthType.DXA });

const cell = (
    width: number,
    children: Paragraph[],
    borders: CellBorders = {},
    edge: CellEdge = 'middle',
    vertical = 70,
): TableCell =>
    new TableCell({
        width: dxa(width),
        margins: cellMargins(edge, vertical),
        verticalAlign: VerticalAlign.TOP,
        borders: {
            top: NO_BORDER,
            bottom: NO_BORDER,
            left: NO_BORDER,
            right: NO_BORDER,
            ...borders,
        },
        children,
    });

const headCell = (
    width: number,
    text: string,
    alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT,
    edge: CellEdge = 'middle',
): TableCell =>
    cell(
        width,
        [
            // шапка таблицы не остаётся внизу листа без первой строки
            bodyParagraph(
                [run(text, { bold: true, size: SIZE_SMALL })],
                alignment,
                true,
            ),
        ],
        { top: RULE, bottom: RULE },
        edge,
    );

const TABLE_BORDERS = {
    top: NO_BORDER,
    bottom: NO_BORDER,
    left: NO_BORDER,
    right: NO_BORDER,
    insideHorizontal: NO_BORDER,
    insideVertical: NO_BORDER,
};

/** Таблица товаров: строка размножается по первой метке `productNumber`. */
const productTable = (): Table => {
    const widths = [500, 4038, 1200, 1200, 700, 700, 1300];
    const right = AlignmentType.RIGHT;
    const rowBorder = { bottom: HAIRLINE };
    const money = (name: string, align = right): Paragraph =>
        bodyParagraph([run(tag(name))], align);

    return new Table({
        width: dxa(CONTENT_WIDTH),
        columnWidths: widths,
        layout: TableLayoutType.FIXED,
        borders: TABLE_BORDERS,
        rows: [
            new TableRow({
                tableHeader: true,
                cantSplit: true,
                children: [
                    headCell(widths[0], '№', AlignmentType.LEFT, 'first'),
                    headCell(widths[1], 'Товар'),
                    headCell(widths[2], 'Прайс', right),
                    headCell(widths[3], 'Цена', right),
                    headCell(widths[4], 'Кол.', right),
                    headCell(widths[5], 'Ед.'),
                    headCell(widths[6], 'Стоимость', right, 'last'),
                ],
            }),
            new TableRow({
                cantSplit: true,
                children: [
                    cell(
                        widths[0],
                        [bodyParagraph([run(tag('productNumber'))])],
                        rowBorder,
                        'first',
                    ),
                    cell(
                        widths[1],
                        [
                            bodyParagraph([run(tag('complectName'))]),
                            ...optionalBlock('complect_sup', [
                                bodyParagraph([
                                    run(tag('complect_sup'), {
                                        size: SIZE_SMALL,
                                        color: COLOR_MUTED,
                                    }),
                                ]),
                            ]),
                        ],
                        rowBorder,
                    ),
                    cell(widths[2], [money('productPriceDefault')], rowBorder),
                    cell(widths[3], [money('productPrice')], rowBorder),
                    cell(widths[4], [money('productQuantity')], rowBorder),
                    cell(
                        widths[5],
                        [bodyParagraph([run(tag('productMeasure'))])],
                        rowBorder,
                    ),
                    cell(widths[6], [money('productSum')], rowBorder, 'last'),
                ],
            }),
        ],
    });
};

/** Итоги под таблицей товаров: справа, в три строки. */
const totalsTable = (): Table => {
    const widths = [3400, 1700];
    // итоги не разрываются между листами: первые две строки держатся со следующей
    const line = (
        label: string,
        name: string,
        strong = false,
        keepNext = true,
    ): TableRow =>
        new TableRow({
            cantSplit: true,
            children: [
                cell(
                    widths[0],
                    [
                        bodyParagraph(
                            [run(label, { bold: strong })],
                            AlignmentType.RIGHT,
                            keepNext,
                        ),
                    ],
                    {},
                    'middle',
                    35,
                ),
                cell(
                    widths[1],
                    [
                        bodyParagraph(
                            [run(tag(name), { bold: strong })],
                            AlignmentType.RIGHT,
                            keepNext,
                        ),
                    ],
                    {},
                    'last',
                    35,
                ),
            ],
        });

    return new Table({
        width: dxa(widths[0] + widths[1]),
        columnWidths: widths,
        alignment: AlignmentType.RIGHT,
        layout: TableLayoutType.FIXED,
        borders: TABLE_BORDERS,
        rows: [
            line('Итого стоимость в месяц', 'total_month_sum'),
            line('Срок аванса (мес.)', 'prepayment_quantity'),
            line('Итого стоимость', 'contract_total_sum', true, false),
        ],
    });
};

/** Две колонки без линий: наполнение и LT-сервисы. */
const twoColumns = (left: string, right: string): Table => {
    const half = CONTENT_WIDTH / 2;
    return new Table({
        width: dxa(CONTENT_WIDTH),
        columnWidths: [half, half],
        layout: TableLayoutType.FIXED,
        borders: TABLE_BORDERS,
        rows: [
            new TableRow({
                children: [
                    cell(half, [bodyParagraph([run(tag(left))])], {}, 'first'),
                    cell(half, [bodyParagraph([run(tag(right))])], {}, 'last'),
                ],
            }),
        ],
    });
};

/** Контакты: строка размножается по первой метке `contact_name`. */
const contactsTable = (): Table => {
    const widths = [3000, 2000, 2100, 2538];
    const rowBorder = { bottom: HAIRLINE };
    const text = (name: string): Paragraph => bodyParagraph([run(tag(name))]);

    return new Table({
        width: dxa(CONTENT_WIDTH),
        columnWidths: widths,
        layout: TableLayoutType.FIXED,
        borders: TABLE_BORDERS,
        rows: [
            new TableRow({
                tableHeader: true,
                cantSplit: true,
                children: [
                    headCell(
                        widths[0],
                        'ФИО, должность',
                        AlignmentType.LEFT,
                        'first',
                    ),
                    headCell(widths[1], 'Телефон'),
                    headCell(widths[2], 'Лояльность'),
                    headCell(
                        widths[3],
                        'Комментарий',
                        AlignmentType.LEFT,
                        'last',
                    ),
                ],
            }),
            new TableRow({
                cantSplit: true,
                children: [
                    cell(
                        widths[0],
                        [
                            text('contact_name'),
                            ...optionalBlock('contact_post', [
                                bodyParagraph([
                                    run(tag('contact_post'), {
                                        size: SIZE_SMALL,
                                        color: COLOR_MUTED,
                                    }),
                                ]),
                            ]),
                        ],
                        rowBorder,
                        'first',
                    ),
                    cell(widths[1], [text('contact_phone')], rowBorder),
                    cell(widths[2], [text('contact_status')], rowBorder),
                    cell(
                        widths[3],
                        [text('contact_comment')],
                        rowBorder,
                        'last',
                    ),
                ],
            }),
        ],
    });
};

/** Пустой промежуток точной высоты (twips): без пустой строки по кеглю абзаца. */
const spacer = (height: number, keepNext = false): Paragraph =>
    new Paragraph({
        keepNext,
        spacing: {
            before: 0,
            after: 0,
            line: height,
            lineRule: LineRuleType.EXACT,
        },
        children: [run('', { size: 2 })],
    });

/** Содержимое документа: порядок разделов и их поля. */
const buildBody = (
    variant: SupplyReportTemplateVariant,
): Array<Paragraph | Table> => {
    const full = variant === 'common';

    return [
        new Paragraph({
            heading: HeadingLevel.TITLE,
            spacing: { before: 0, after: 60 },
            children: [run('Отчёт о продаже', { bold: true, size: 34 })],
        }),
        ...optionalBlock('total_product_name', [
            new Paragraph({
                spacing: { before: 0, after: 60 },
                children: [
                    run(tag('total_product_name'), {
                        size: 21,
                        color: COLOR_MUTED,
                    }),
                ],
            }),
        ]),

        sectionHeading('Продажа и поставка'),
        field('Продажа', 'sale_date'),
        field('Клиент ждёт звонка', 'client_call_date'),
        field('Поставка', 'supply_date'),
        field('Менеджер', 'manager_op'),
        ...(full ? [field('Автор заявки', 'manager_tmc')] : []),
        ...(full ? [field('Источник', 'op_source_select')] : []),
        ...(full ? [field('Регион', 'region')] : []),
        field('Битрикс ID', 'bx_deal'),
        field('Поставщик', 'provider_fullname'),

        sectionHeading('Клиент'),
        field('Организация', 'client_company_name'),
        field('ИНН', 'client_inn'),
        ...optionalBlock('client_company_primary_address', [
            bareLine(run(tag('client_company_primary_address'))),
        ]),
        ...(full
            ? [
                  field('Финансы клиента', 'op_category'),
                  field('Особенности оплаты счетов', 'op_client_type'),
                  field('Конкуренты', 'op_concurents'),
                  field('Что известно', 'supply_information'),
              ]
            : []),
        ...optionalBlock('client_rq_block', [
            fieldLine('Реквизиты', run(tag('client_rq'))),
        ]),

        sectionHeading('Договор и счёт'),
        field('Договор создан', 'is_contract_done'),
        field('Дата и номер договора', 'contract_number'),
        field('Тип договора', 'contract_type'),
        field('Судьба договора', 'contract_result'),
        fieldLine(
            'Срок действия',
            run('с '),
            run(tag('contract_start')),
            run(' по '),
            run(tag('contract_end')),
        ),
        ...optionalBlock('present_period', [
            bareLine(run(tag('present_period'))),
        ]),
        field('Счёт создан', 'is_invoice_done'),
        field('Дата и номер счёта', 'invoice_number'),
        field('Судьба счёта', 'invoice_result'),
        field('Дата оплаты', 'first_pay_date'),

        sectionHeading('Комплект и стоимость'),
        productTable(),
        spacer(120, true),
        totalsTable(),

        sectionHeading('Наполнение'),
        field('Правовая поддержка', 'complect_pk'),
        spacer(60),
        twoColumns('complect_fields_left', 'complect_fields_right'),
        subHeading('LT-сервисы'),
        twoColumns('complect_lt_left', 'complect_lt_right'),

        sectionHeading('Контакты'),
        ...optionalBlock('garant_client_assigned_name', [
            new Paragraph({
                spacing: { before: 0, after: 70 },
                children: [
                    run(tag('garant_client_assigned_name')),
                    run(tag('garant_client_assigned_phone')),
                ],
            }),
        ]),
        ...optionalBlock('email_garant', [
            new Paragraph({
                spacing: { before: 0, after: 70 },
                children: [run(tag('email_garant'))],
            }),
        ]),
        spacer(100),
        contactsTable(),

        sectionHeading('Описание ситуации, примечания'),
        new Paragraph({
            spacing: { before: 0, after: 0 },
            children: [run(tag('situation_comments'))],
        }),
    ];
};

const buildFooter = (): Footer =>
    new Footer({
        children: [
            new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                    new TextRun({
                        font: FONT,
                        size: 16,
                        color: COLOR_MUTED,
                        children: [
                            'Стр. ',
                            PageNumber.CURRENT,
                            ' из ',
                            PageNumber.TOTAL_PAGES,
                        ],
                    }),
                ],
            }),
        ],
    });

/**
 * Архив без записей-каталогов (`word/`, `_rels/`): Word через облачные
 * сервисы совместного редактирования их не принимает. `[Content_Types].xml`
 * идёт первым, как у документов самого Word.
 */
const withoutFolderEntries = (docx: Buffer): Buffer => {
    const source = new PizZip(docx);
    const target = new PizZip();
    const names = Object.keys(source.files)
        .filter(name => !source.files[name].dir)
        .sort((a, b) =>
            a === '[Content_Types].xml'
                ? -1
                : b === '[Content_Types].xml'
                  ? 1
                  : 0,
        );
    for (const name of names) {
        target.file(name, source.files[name].asNodeBuffer());
    }
    return target.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
};

/** docx шаблона отчёта о поставке. */
export const buildSupplyReportTemplate = async (
    variant: SupplyReportTemplateVariant = 'common',
): Promise<Buffer> => {
    const document = new Document({
        creator: 'April',
        title: 'Отчёт о продаже',
        description: 'Шаблон отчёта о поставке',
        styles: {
            default: {
                document: {
                    run: {
                        font: FONT,
                        size: SIZE_BASE,
                        color: COLOR_TEXT,
                        language: { value: 'ru-RU' },
                    },
                    paragraph: { spacing: { line: 252, after: 0 } },
                },
                title: {
                    run: { font: FONT, size: 34, bold: true },
                    paragraph: {
                        spacing: { before: 0, after: 60 },
                        keepNext: true,
                    },
                },
                heading2: {
                    run: { font: FONT, size: 22, bold: true },
                    paragraph: {
                        spacing: { before: 280, after: 120 },
                        keepNext: true,
                    },
                },
            },
        },
        sections: [
            {
                properties: {
                    page: {
                        size: { width: PAGE.width, height: PAGE.height },
                        margin: {
                            top: PAGE.margin,
                            right: PAGE.margin,
                            bottom: PAGE.margin,
                            left: PAGE.margin,
                            header: 567,
                            footer: 567,
                        },
                    },
                },
                footers: { default: buildFooter() },
                children: buildBody(variant),
            },
        ],
    });

    return withoutFolderEntries(await Packer.toBuffer(document));
};
