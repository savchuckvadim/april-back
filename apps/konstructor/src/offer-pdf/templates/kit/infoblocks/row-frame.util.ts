import type { OfferPdfTheme } from '../theme/offer-pdf-theme';
import { FRAME, GRID } from './infoblocks.layout';

/**
 * Рамка таблицы — на строках, как в таблице цен: обёртка при разрыве
 * тянется до низа листа, и её рамка рисовала пустую клетку под последней
 * строкой. Соседние строки делят линию (marginTop: -GRID), поэтому
 * таблица закрыта и на разрыве между строками.
 */
export const rowFrameOf = ({ colors }: OfferPdfTheme) =>
    ({
        marginTop: -GRID,
        borderLeftWidth: FRAME,
        borderRightWidth: FRAME,
        borderTopWidth: GRID,
        borderBottomWidth: GRID,
        borderColor: colors.tableBorder,
    }) as const;
