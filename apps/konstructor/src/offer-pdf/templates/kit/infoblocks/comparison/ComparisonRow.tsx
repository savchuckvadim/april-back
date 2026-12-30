import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { IComparisonRowRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';
import { ComparisonCell } from './ComparisonCell';

export interface ComparisonRowProps {
    row: IComparisonRowRenderData;
    theme: OfferPdfTheme;
}

/** Строка сравнения: один и тот же блок у двух комплектов. Не рвётся. */
export const ComparisonRow: FC<ComparisonRowProps> = ({ row, theme }) => (
    <View style={comparisonStyles(theme).row} wrap={false}>
        <ComparisonCell name={row.LeftName} theme={theme} />
        <ComparisonCell name={row.RightName} last theme={theme} />
    </View>
);
