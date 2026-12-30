import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import { TECH_SLOGAN } from '../../kit/brand/tech-slogan';
import { BrandCover } from '../../kit/cover/BrandCover';
import { CoverBadge } from '../../kit/cover/CoverBadge';
import { SheetBackground } from '../../kit/decor/SheetBackground';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { coverTextColor } from '../../kit/theme/theme-colors.util';
import { PULSE_ASSETS, PULSE_BADGE } from '../pulse.theme';
import { pulseCoverStyles } from './pulse-cover.styles';

/** Титульник «Импульса»: ночной лист, рука касается светового вихря */
export const PulseCover: FC<OfferPdfChromeProps> = ({ model, theme }) => {
    const styles = pulseCoverStyles(theme);
    return (
        <BrandCover
            model={model}
            theme={theme}
            styles={styles}
            background={
                <>
                    <View style={styles.paper} />
                    <SheetBackground
                        image={model.assets?.images[PULSE_ASSETS.cover]}
                    />
                </>
            }
            logoColor={coverTextColor(theme)}
            beforeProduct={
                <CoverBadge
                    text={TECH_SLOGAN}
                    theme={theme}
                    background={PULSE_BADGE}
                />
            }
        />
    );
};
