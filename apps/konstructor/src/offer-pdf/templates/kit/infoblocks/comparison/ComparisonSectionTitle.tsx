import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';

export interface ComparisonSectionTitleProps {
    title: string;
    theme: OfferPdfTheme;
}

/** Заголовок раздела таблицы сравнения — строка на всю ширину с подложкой */
export const ComparisonSectionTitle: FC<ComparisonSectionTitleProps> = ({
    title,
    theme,
}) => {
    const styles = comparisonStyles(theme);
    return (
        <View style={[styles.row, styles.shaded]} wrap={false}>
            <View style={styles.cellSection}>
                <Text style={styles.sectionTitle}>{title}</Text>
            </View>
        </View>
    );
};
