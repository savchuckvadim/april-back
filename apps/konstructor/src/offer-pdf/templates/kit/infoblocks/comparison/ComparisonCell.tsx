import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';

export interface ComparisonCellProps {
    /** Название блока; пусто — на этой стороне его нет, ячейка серая */
    name: string;
    /** Правая колонка: без линии справа */
    last?: boolean;
    theme: OfferPdfTheme;
}

/** Ячейка сравнения: название блока или серая заливка */
export const ComparisonCell: FC<ComparisonCellProps> = ({
    name,
    last = false,
    theme,
}) => {
    const styles = comparisonStyles(theme);
    return (
        <View
            style={[
                styles.cell,
                ...(last ? [styles.cellLast] : []),
                ...(name ? [] : [styles.cellAbsent]),
            ]}
        >
            {name ? <Text style={styles.name}>{name}</Text> : null}
        </View>
    );
};
