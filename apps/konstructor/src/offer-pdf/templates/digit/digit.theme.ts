import { OFFER_PDF_FONTS } from '../../fonts/offer-pdf-fonts';
import type { OfferPdfTheme } from '../kit/theme/offer-pdf-theme';

/**
 * «Цифра» — принт вордовского КП клиента: белый лист, тонкая рамка с точкой,
 * сине-фиолетовая плашка «Современные технологии» и дорожки микросхемы.
 * Всё рисуется вектором (lib/digit-print.util), картинок у стиля нет.
 */
export const DIGIT_THEME: OfferPdfTheme = {
    code: 'digit',
    colors: {
        text: '#17213C',
        muted: '#5C6885',
        accent: '#3B5BF5',
        danger: '#D92D4A',
        line: '#DEE7FB',
        shade: '#F0F4FF',
        tableBorder: '#C9D6F6',
        accentSoft: '#F0F4FF',
        accentStrong: '#4338D8',
        gradient: ['#0A62F7', '#9A33F4'],
    },
    sizes: { xs: 7.5, sm: 8.5, base: 10, lg: 11.5, h2: 15, h1: 30 },
    page: {
        paddingTop: 92,
        paddingBottom: 66,
        paddingHorizontal: 46,
        edge: 28,
    },
    fonts: {
        body: OFFER_PDF_FONTS.ptSans,
        heading: OFFER_PDF_FONTS.manrope,
    },
    lineHeight: 1.35,
    infoblocks: { namesColumns: 2 },
    // черта подвала — дорожка микросхемы в подложке (DigitSheetTrace)
    footer: { ownLine: true },
};
