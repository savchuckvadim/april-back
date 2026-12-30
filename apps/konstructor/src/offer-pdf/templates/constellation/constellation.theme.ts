import { OFFER_PDF_FONTS } from '../../fonts/offer-pdf-fonts';
import type { OfferPdfTheme } from '../kit/theme/offer-pdf-theme';

/** Картинки «Созвездия» в storage/app/konstructor/offer-pdf */
export const CONSTELLATION_ASSETS = {
    cover: 'constellation/cover.jpg',
} as const;

/**
 * «Созвездие» — светлый технологичный стиль в духе lt.garant.ru: на титульнике
 * сеть узлов и круг прибора со значками сервисов, на листах фрагмент той же
 * сети в углу. Заголовки — Montserrat, как на сайте, текст — PT Sans.
 */
export const CONSTELLATION_THEME: OfferPdfTheme = {
    code: 'constellation',
    colors: {
        text: '#11233F',
        muted: '#586B87',
        accent: '#1C72C9',
        danger: '#D92D4A',
        line: '#D5E7F7',
        shade: '#ECF5FD',
        tableBorder: '#BCD8F0',
        accentSoft: '#ECF5FD',
        accentStrong: '#0E3F8C',
        gradient: ['#26B4E4', '#7C6CF2'],
    },
    sizes: { xs: 7.5, sm: 8.5, base: 10, lg: 11.5, h2: 15, h1: 28 },
    page: {
        paddingTop: 92,
        paddingBottom: 66,
        paddingHorizontal: 46,
        edge: 28,
    },
    fonts: {
        body: OFFER_PDF_FONTS.ptSans,
        heading: OFFER_PDF_FONTS.montserrat,
    },
    lineHeight: 1.35,
    infoblocks: { namesColumns: 2 },
    footer: { gradientHeight: 1.6 },
};
