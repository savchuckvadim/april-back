import type { FC } from 'react';
import { StyleSheet, Text, View } from '@react-pdf/renderer';
import { TECH_SLOGAN } from '../../kit/brand/tech-slogan';
import { BrandHeader } from '../../kit/chrome/BrandHeader';
import type { OfferPdfChromeProps } from '../../kit/document/offer-pdf-chrome';
import { themedStyles } from '../../kit/theme/themed-styles';
import { DigitPlaque } from './DigitPlaque';

const PLAQUE = { width: 186, height: 27 } as const;
/** Логотип и компания — левее плашки */
const BRAND_WIDTH = '61%';

const headerStyles = themedStyles(({ page, fonts }) =>
    StyleSheet.create({
        plaque: {
            position: 'absolute',
            top: page.edge - 5,
            right: page.paddingHorizontal,
        },
        title: {
            fontFamily: fonts.heading,
            fontSize: 8.5,
            fontWeight: 'bold',
            color: '#FFFFFF',
        },
    }),
);

/** Шапка «Цифры»: логотип и компания слева, мелкая плашка принта справа вместо даты */
export const DigitHeader: FC<OfferPdfChromeProps> = ({ model, theme }) => {
    const styles = headerStyles(theme);
    return (
        <>
            <BrandHeader
                model={model}
                theme={theme}
                withDate={false}
                brandMaxWidth={BRAND_WIDTH}
            />
            <View fixed style={styles.plaque}>
                <DigitPlaque id="digit-plaque-sheet" {...PLAQUE}>
                    <Text style={styles.title}>{TECH_SLOGAN}</Text>
                </DigitPlaque>
            </View>
        </>
    );
};
