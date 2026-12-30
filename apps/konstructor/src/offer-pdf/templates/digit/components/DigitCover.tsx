import type { FC } from 'react';
import { Path, Text, View } from '@react-pdf/renderer';
import { TECH_SLOGAN, TECH_SLOGAN_NOTE } from '../../kit/brand/tech-slogan';
import { BrandCover } from '../../kit/cover/BrandCover';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { CORNER_PATH, FRAME_COLOR, FRAME_LINE } from '../lib/digit-frame.util';
import { CIRCUIT_BOX, PRINT_SCALE } from '../lib/digit-print.util';
import {
    COVER_GLOW,
    COVER_PLAQUE,
    digitCoverStyles,
} from './digit-cover.styles';
import { DigitCircuit } from './DigitCircuit';
import { DigitFrame } from './DigitFrame';
import { DigitGlow } from './DigitGlow';
import { DigitPlaque } from './DigitPlaque';

/** Титульник «Цифры»: рамка, крупная плашка и дорожки в размер принта клиента */
export const DigitCover: FC<OfferPdfChromeProps> = ({ model, theme }) => {
    const styles = digitCoverStyles(theme);
    return (
        <BrandCover
            model={model}
            theme={theme}
            styles={styles}
            background={
                <>
                    <View style={styles.glow}>
                        <DigitGlow size={COVER_GLOW} />
                    </View>
                    <View style={styles.sheet}>
                        <DigitFrame>
                            <Path
                                d={CORNER_PATH}
                                stroke={FRAME_COLOR}
                                strokeWidth={FRAME_LINE}
                                fill="none"
                            />
                        </DigitFrame>
                    </View>
                    <View style={styles.circuit}>
                        <DigitCircuit width={CIRCUIT_BOX.width * PRINT_SCALE} />
                    </View>
                    <View style={styles.plaque}>
                        <DigitPlaque id="digit-plaque-cover" {...COVER_PLAQUE}>
                            <Text style={styles.plaqueTitle}>
                                {TECH_SLOGAN.replace(' ', '\n')}
                            </Text>
                            <Text style={styles.plaqueNote}>
                                {TECH_SLOGAN_NOTE}
                            </Text>
                        </DigitPlaque>
                    </View>
                </>
            }
        />
    );
};
