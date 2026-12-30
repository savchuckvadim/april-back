import { OFFER_PDF_FONTS } from '../../fonts/offer-pdf-fonts';
import type { OfferPdfTheme } from '../kit/theme/offer-pdf-theme';

/** Картинки «Импульса» в storage/app/konstructor/offer-pdf */
export const PULSE_ASSETS = { cover: 'pulse/cover.jpg' } as const;

/** Подписи титульника на тёмном и плашка над комплектом */
export const PULSE_AMBER = '#F9C66B';
export const PULSE_BADGE = '#EF4B55';

/**
 * «Импульс» — тёмный технологичный стиль в духе iskra.garant.ru: ночной
 * титульник со световым вихрем, на белых листах тёмная шапка-капсула и линия
 * импульса в подвале. Заголовки — Montserrat, текст — PT Sans.
 */
export const PULSE_THEME: OfferPdfTheme = {
    code: 'pulse',
    colors: {
        text: '#151B2B',
        muted: '#5B647A',
        accent: '#DB5410',
        danger: '#D8283F',
        line: '#E3E7F1',
        shade: '#F1F4FA',
        tableBorder: '#CDD4E4',
        accentSoft: '#FFF1E6',
        accentStrong: '#0B1B45',
        coverPaper: '#050713',
        coverText: '#FFFFFF',
        gradient: ['#F7B64B', '#EF4B55'],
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
        heading: OFFER_PDF_FONTS.montserrat,
    },
    lineHeight: 1.35,
    infoblocks: { namesColumns: 2 },
    // черта подвала — линия импульса в подложке (PulseLine)
    footer: { ownLine: true },
};
