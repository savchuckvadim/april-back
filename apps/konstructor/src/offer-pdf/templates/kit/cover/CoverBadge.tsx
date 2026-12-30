import type { FC } from 'react';
import { StyleSheet, Text, View } from '@react-pdf/renderer';
import type { OfferPdfTheme } from '../theme/offer-pdf-theme';
import { themedStyles } from '../theme/themed-styles';

export interface CoverBadgeProps {
    text: string;
    theme: OfferPdfTheme;
    background: string;
    /** Цвет надписи; не задан — белый */
    color?: string;
}

const badgeStyles = themedStyles(({ fonts, sizes }) =>
    StyleSheet.create({
        badge: {
            alignSelf: 'flex-start',
            borderRadius: 9,
            paddingVertical: 4,
            paddingHorizontal: 11,
            marginBottom: 14,
        },
        text: {
            fontFamily: fonts.heading,
            fontSize: sizes.sm,
            fontWeight: 'bold',
            lineHeight: 1.3,
        },
    }),
);

/** Плашка-подпись над комплектом на титульнике */
export const CoverBadge: FC<CoverBadgeProps> = ({
    text,
    theme,
    background,
    color = '#FFFFFF',
}) => {
    const styles = badgeStyles(theme);
    return (
        <View style={[styles.badge, { backgroundColor: background }]}>
            <Text style={[styles.text, { color }]}>{text}</Text>
        </View>
    );
};
