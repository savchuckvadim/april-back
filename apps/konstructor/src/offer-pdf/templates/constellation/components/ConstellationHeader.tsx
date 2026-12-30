import type { FC } from 'react';
import { BrandHeader } from '../../kit/chrome/BrandHeader';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';

/** Правее шапки — сеть узлов подложки */
const BRAND_WIDTH = '64%';

/** Шапка «Созвездия»: логотип и компания; справа вместо даты сеть подложки */
export const ConstellationHeader: FC<OfferPdfChromeProps> = props => (
    <BrandHeader {...props} withDate={false} brandMaxWidth={BRAND_WIDTH} />
);
