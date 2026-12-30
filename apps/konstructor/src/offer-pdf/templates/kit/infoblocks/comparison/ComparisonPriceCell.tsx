import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { IComparisonSideRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';

export interface ComparisonPriceCellProps {
    side: IComparisonSideRenderData;
    /** Правая колонка: без линии справа */
    last?: boolean;
    theme: OfferPdfTheme;
}

/** Сумма набора и срок, за который она посчитана: «84000.00 руб. за 12 месяцев» */
export const ComparisonPriceCell: FC<ComparisonPriceCellProps> = ({
    side,
    last = false,
    theme,
}) => {
    const styles = comparisonStyles(theme);
    return (
        <View style={[styles.cell, ...(last ? [styles.cellLast] : [])]}>
            {side.ComplectSum ? (
                <Text style={styles.sum}>
                    {side.ComplectSum} руб.
                    {side.ComplectTerm ? (
                        <Text style={styles.term}> за {side.ComplectTerm}</Text>
                    ) : null}
                </Text>
            ) : null}
        </View>
    );
};
