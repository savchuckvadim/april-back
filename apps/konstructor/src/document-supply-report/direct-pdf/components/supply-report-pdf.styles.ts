import { StyleSheet } from '@react-pdf/renderer';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';

/** Поля листа A4: 2 см по бокам, как у Word-шаблона. */
export const PAGE_MARGIN = 57;
/** Ширина колонки подписей у строк «поле — значение» (5 см). */
export const LABEL_WIDTH = 142;
/**
 * Верхний ряд в две колонки: ширина колонки (остаток строки — промежуток) и
 * подпись внутри неё. В подпись одной строкой входит «Дата и номер договора».
 */
export const TOP_COLUMN = { width: '48%', label: 106 } as const;
/** Нижнее поле: под номер страницы. */
const PAGE_BOTTOM = 62;

/** Ширины колонок таблицы товаров; название берёт остаток строки. */
export const PRODUCT_COLUMNS = {
    number: 24,
    price: 60,
    quantity: 34,
    measure: 36,
    sum: 66,
} as const;

/** Ширины колонок таблицы контактов, доли строки. */
export const CONTACT_COLUMNS = {
    name: '31%',
    phone: '21%',
    status: '22%',
    comment: '26%',
} as const;

/**
 * Колонка подписей. Место под неё держит отступ значения, поэтому значение
 * стоит в своей колонке и без подписи, и на следующем листе, куда уходит
 * только продолжение длинного текста.
 */
const labelBox = (width: number) =>
    ({ width, marginRight: -width, paddingRight: 6, flexShrink: 0 }) as const;

/** Колонка значений: остаток строки за колонкой подписей. */
const valueBox = (labelWidth: number) =>
    ({
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: 0,
        marginLeft: labelWidth,
    }) as const;

const cache = new WeakMap<
    SupplyReportPdfTheme,
    ReturnType<typeof buildStyles>
>();

const buildStyles = ({
    colors,
    sizes,
    fonts,
    lineHeight,
}: SupplyReportPdfTheme) =>
    StyleSheet.create({
        // lineHeight на листе гасит динамический текст (номер страницы), поэтому
        // интерлиньяж стоит на обёртке содержимого
        page: {
            fontFamily: fonts.body,
            fontSize: sizes.base,
            color: colors.text,
            paddingTop: PAGE_MARGIN,
            paddingBottom: PAGE_BOTTOM,
            paddingHorizontal: PAGE_MARGIN,
        },
        content: { fontSize: sizes.base, lineHeight },
        pageNumber: {
            position: 'absolute',
            bottom: 28,
            right: PAGE_MARGIN,
            width: 80,
            height: Math.ceil(sizes.small * 1.5),
            fontSize: sizes.small,
            color: colors.muted,
            textAlign: 'right',
        },

        // lineHeight обёртки react-pdf разворачивает в пункты по кеглю обёртки
        // и отдаёт потомкам готовым числом: у крупного заголовка своя строка,
        // иначе он налезает на следующую
        title: {
            fontSize: sizes.title,
            lineHeight: 1.2,
            fontWeight: 'bold',
            marginBottom: 3,
        },
        subtitle: {
            fontSize: sizes.base + 1,
            lineHeight: 1.3,
            color: colors.muted,
        },

        heading: {
            fontSize: sizes.heading,
            fontWeight: 'bold',
            marginTop: 16,
            marginBottom: 7,
            paddingBottom: 3,
            borderBottomWidth: 0.5,
            borderBottomColor: colors.muted,
        },
        subHeading: {
            fontWeight: 'bold',
            marginTop: 9,
            marginBottom: 3,
        },

        fieldRow: { flexDirection: 'row', marginBottom: 3.5 },
        fieldLabel: { ...labelBox(LABEL_WIDTH), color: colors.muted },
        fieldValue: valueBox(LABEL_WIDTH),
        fieldLabelNarrow: {
            ...labelBox(TOP_COLUMN.label),
            color: colors.muted,
        },
        fieldValueNarrow: valueBox(TOP_COLUMN.label),
        line: { marginBottom: 3.5 },

        tableHead: {
            flexDirection: 'row',
            borderTopWidth: 0.75,
            borderBottomWidth: 0.75,
            borderColor: colors.rule,
            paddingVertical: 3,
        },
        headText: { fontSize: sizes.small, fontWeight: 'bold' },
        tableRow: {
            flexDirection: 'row',
            borderBottomWidth: 0.5,
            borderBottomColor: colors.hairline,
            paddingVertical: 4,
        },
        tableCaption: {
            flexDirection: 'row',
            borderBottomWidth: 0.5,
            borderBottomColor: colors.muted,
            paddingTop: 8,
            paddingBottom: 3,
        },
        cellRight: { textAlign: 'right' },
        cellPad: { paddingRight: 6 },
        colNumber: { width: PRODUCT_COLUMNS.number, flexShrink: 0 },
        colName: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 8 },
        colPrice: { width: PRODUCT_COLUMNS.price, flexShrink: 0 },
        colQuantity: { width: PRODUCT_COLUMNS.quantity, flexShrink: 0 },
        colMeasure: {
            width: PRODUCT_COLUMNS.measure,
            flexShrink: 0,
            paddingLeft: 6,
        },
        colSum: { width: PRODUCT_COLUMNS.sum, flexShrink: 0 },
        supply: { fontSize: sizes.small, color: colors.muted },

        totals: { marginTop: 8, alignItems: 'flex-end' },
        totalRow: { flexDirection: 'row', marginBottom: 2 },
        totalLabel: { width: 170, textAlign: 'right', paddingRight: 8 },
        totalValue: { width: 80, textAlign: 'right' },
        strong: { fontWeight: 'bold' },

        topRow: { flexDirection: 'row' },
        topColumn: { width: TOP_COLUMN.width },
        // отступ держит колонку справа и на листе, где левая уже закончилась
        topColumnRight: { marginLeft: 'auto' },

        columns: { flexDirection: 'row' },
        column: { width: '50%', paddingRight: 10 },

        contactName: { width: CONTACT_COLUMNS.name, paddingRight: 8 },
        contactPhone: { width: CONTACT_COLUMNS.phone, paddingRight: 8 },
        contactStatus: { width: CONTACT_COLUMNS.status, paddingRight: 8 },
        contactComment: { width: CONTACT_COLUMNS.comment },
        contactsTable: { marginTop: 4 },
    });

/** Стили по теме: собираются один раз на тему. */
export const supplyReportStyles = (
    theme: SupplyReportPdfTheme,
): ReturnType<typeof buildStyles> => {
    const cached = cache.get(theme);
    if (cached) return cached;
    const built = buildStyles(theme);
    cache.set(theme, built);
    return built;
};
