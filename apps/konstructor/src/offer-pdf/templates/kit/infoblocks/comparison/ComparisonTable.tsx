import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';
import { hasComparisonPrice } from './comparison.util';
import { ComparisonHead } from './ComparisonHead';
import { ComparisonPrice } from './ComparisonPrice';
import { ComparisonSection } from './ComparisonSection';

export interface ComparisonTableProps {
    comparison: IComparisonRenderData;
    theme: OfferPdfTheme;
}

/** Таблица сравнения: шапка с комплектами, разделы наполнения и суммы наборов */
export const ComparisonTable: FC<ComparisonTableProps> = ({
    comparison,
    theme,
}) => (
    <View style={comparisonStyles(theme).table}>
        <ComparisonHead comparison={comparison} theme={theme} />
        {comparison.ComparisonGroups.map(group => (
            <ComparisonSection
                key={group.ComparisonGroupName}
                group={group}
                theme={theme}
            />
        ))}
        {hasComparisonPrice(comparison) ? (
            <ComparisonPrice comparison={comparison} theme={theme} />
        ) : null}
    </View>
);
