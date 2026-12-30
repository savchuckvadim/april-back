import type { FC } from 'react';
import { TECH_SLOGAN } from '../../kit/brand/tech-slogan';
import { BrandCover } from '../../kit/cover/BrandCover';
import { CoverBadge } from '../../kit/cover/CoverBadge';
import { SheetBackground } from '../../kit/decor/SheetBackground';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { CONSTELLATION_ASSETS } from '../constellation.theme';
import { constellationCoverStyles } from './constellation-cover.styles';

/** Титульник «Созвездия»: сеть узлов со значками сервисов вокруг круга прибора */
export const ConstellationCover: FC<OfferPdfChromeProps> = ({
    model,
    theme,
}) => (
    <BrandCover
        model={model}
        theme={theme}
        styles={constellationCoverStyles(theme)}
        background={
            <SheetBackground
                image={model.assets?.images[CONSTELLATION_ASSETS.cover]}
            />
        }
        beforeProduct={
            <CoverBadge
                text={TECH_SLOGAN}
                theme={theme}
                background={theme.colors.accent}
            />
        }
    />
);
