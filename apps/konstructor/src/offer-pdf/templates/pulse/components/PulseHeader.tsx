import type { FC } from 'react';
import { BrandHeader } from '../../kit/chrome/BrandHeader';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { coverTextColor } from '../../kit/theme/theme-colors.util';

/** Шапка «Импульса»: логотип, компания и дата белым — под ними тёмная капсула */
export const PulseHeader: FC<OfferPdfChromeProps> = ({ model, theme }) => {
    const color = coverTextColor(theme);
    return (
        <BrandHeader
            model={model}
            theme={theme}
            logoColor={color}
            textColor={color}
        />
    );
};
