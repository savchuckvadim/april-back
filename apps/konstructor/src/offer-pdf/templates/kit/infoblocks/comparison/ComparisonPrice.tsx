import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';
import { COMPARISON_PRICE_TITLE } from './comparison.util';
import { ComparisonPriceCell } from './ComparisonPriceCell';
import { ComparisonSectionTitle } from './ComparisonSectionTitle';

export interface ComparisonPriceProps {
    comparison: IComparisonRenderData;
    theme: OfferPdfTheme;
}

/** Последний раздел таблицы сравнения: суммы двух наборов рядом. Не рвётся. */
export const ComparisonPrice: FC<ComparisonPriceProps> = ({
    comparison,
    theme,
}) => (
    <View wrap={false}>
        <ComparisonSectionTitle title={COMPARISON_PRICE_TITLE} theme={theme} />
        <View style={comparisonStyles(theme).row}>
            <ComparisonPriceCell side={comparison.Left} theme={theme} />
            <ComparisonPriceCell side={comparison.Right} last theme={theme} />
        </View>
    </View>
);
