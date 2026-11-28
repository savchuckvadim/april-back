import { OFFER_PDF_FONT_FAMILY } from '@app/konstructor/offer-pdf/fonts/offer-pdf-fonts';

/**
 * Тема PDF-отчёта: цвета, кегли и шрифт. Отчёт служебный и печатается на
 * чёрно-белом принтере, поэтому тема монохромная: цвет несёт только серый
 * для подписей и линий.
 */
export interface SupplyReportPdfTheme {
    readonly code: string;
    readonly colors: {
        readonly text: string;
        readonly muted: string;
        /** Тонкие линии между строками */
        readonly hairline: string;
        /** Линии шапки таблицы и заголовков разделов */
        readonly rule: string;
    };
    readonly sizes: {
        readonly title: number;
        readonly heading: number;
        readonly base: number;
        readonly small: number;
    };
    readonly fonts: { readonly body: string };
    readonly lineHeight: number;
}

/**
 * Стиль отчёта: код и тема. Раскладка у всех стилей одна и живёт в
 * компонентах `direct-pdf/components`; новый стиль — новая запись здесь.
 */
export interface SupplyReportPdfStyle {
    readonly code: string;
    readonly name: string;
    readonly theme: SupplyReportPdfTheme;
}

export const SUPPLY_REPORT_PDF_MINIMAL_STYLE: SupplyReportPdfStyle = {
    code: 'minimal',
    name: 'Минимализм',
    theme: {
        code: 'minimal',
        colors: {
            text: '#1A1A1A',
            muted: '#595959',
            hairline: '#C8C8C8',
            rule: '#404040',
        },
        sizes: { title: 17, heading: 11.5, base: 9.5, small: 8.5 },
        fonts: { body: OFFER_PDF_FONT_FAMILY },
        lineHeight: 1.3,
    },
};

export const SUPPLY_REPORT_PDF_STYLES: readonly SupplyReportPdfStyle[] = [
    SUPPLY_REPORT_PDF_MINIMAL_STYLE,
];

export const SUPPLY_REPORT_PDF_DEFAULT_STYLE_CODE =
    SUPPLY_REPORT_PDF_MINIMAL_STYLE.code;

/** Стиль по коду; не задан или неизвестен — стиль по умолчанию. */
export const findSupplyReportPdfStyle = (
    code?: string | null,
): SupplyReportPdfStyle =>
    SUPPLY_REPORT_PDF_STYLES.find(style => style.code === code) ??
    SUPPLY_REPORT_PDF_MINIMAL_STYLE;
