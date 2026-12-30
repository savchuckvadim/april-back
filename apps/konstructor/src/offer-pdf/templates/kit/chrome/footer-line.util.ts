import type { OfferPdfTheme } from '../theme/offer-pdf-theme';

/** Толщина градиентной черты, если стиль не задал свою */
const GRADIENT_HEIGHT = 2;

/** Чем подвал отделён от текста листа */
export type FooterLineKind = 'border' | 'gradient' | 'accent' | 'own';

/**
 * Черта подвала по теме: рамка, если стиль её задал; своя — её рисует
 * подложка; у темы с градиентом — градиентная черта; у остальных — линия
 * акцента.
 */
export const footerLineKind = ({
    footer,
    colors,
}: OfferPdfTheme): FooterLineKind => {
    if (footer?.border) return 'border';
    if (footer?.ownLine) return 'own';
    return colors.gradient ? 'gradient' : 'accent';
};

export const footerGradientHeight = ({ footer }: OfferPdfTheme): number =>
    footer?.gradientHeight ?? GRADIENT_HEIGHT;
