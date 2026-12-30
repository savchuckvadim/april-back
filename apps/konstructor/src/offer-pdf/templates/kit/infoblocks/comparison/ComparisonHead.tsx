import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { comparisonStyles } from './comparison.styles';
import { ComparisonHeadCell } from './ComparisonHeadCell';

export interface ComparisonHeadProps {
    comparison: IComparisonRenderData;
    theme: OfferPdfTheme;
}

/**
 * Шапка таблицы сравнения. `fixed` внутри таблицы повторяет её на каждом листе,
 * где таблица продолжается: колонки подписаны и на втором листе.
 */
export const ComparisonHead: FC<ComparisonHeadProps> = ({
    comparison,
    theme,
}) => {
    const styles = comparisonStyles(theme);
    return (
        <View
            fixed
            wrap={false}
            style={[styles.row, styles.shaded, styles.headLine]}
        >
            <ComparisonHeadCell side={comparison.Left} theme={theme} />
            <ComparisonHeadCell side={comparison.Right} last theme={theme} />
        </View>
    );
};
