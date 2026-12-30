import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { IComparisonSideRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';

export interface ComparisonHeadCellProps {
    side: IComparisonSideRenderData;
    /** Правая колонка: без линии справа */
    last?: boolean;
    theme: OfferPdfTheme;
}

/** Шапка колонки: название комплекта и под ним подпись поставки */
export const ComparisonHeadCell: FC<ComparisonHeadCellProps> = ({
    side,
    last = false,
    theme,
}) => {
    const styles = comparisonStyles(theme);
    return (
        <View
            style={[
                styles.cell,
                styles.cellHead,
                ...(last ? [styles.cellLast] : []),
            ]}
        >
            <Text style={styles.complectTitle}>{side.ComplectTitle}</Text>
            {side.ComplectSupplyName ? (
                <Text style={styles.supplyName}>{side.ComplectSupplyName}</Text>
            ) : null}
        </View>
    );
};
