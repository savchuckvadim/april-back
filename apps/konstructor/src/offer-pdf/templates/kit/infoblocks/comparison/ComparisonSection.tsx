import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { IComparisonGroupRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { ComparisonRow } from './ComparisonRow';
import { ComparisonSectionTitle } from './ComparisonSectionTitle';

export interface ComparisonSectionProps {
    group: IComparisonGroupRenderData;
    theme: OfferPdfTheme;
}

/**
 * Раздел таблицы сравнения: заголовок вместе с первой строкой (один внизу
 * листа он не остаётся), затем остальные строки. Строки — фрагментом: они
 * соседи в одной таблице, и таблица рвётся между ними.
 */
export const ComparisonSection: FC<ComparisonSectionProps> = ({
    group,
    theme,
}) => {
    const [first, ...rest] = group.ComparisonRows;
    if (!first) return null;
    return (
        <>
            <View wrap={false}>
                <ComparisonSectionTitle
                    title={group.ComparisonGroupName}
                    theme={theme}
                />
                <ComparisonRow row={first} theme={theme} />
            </View>
            {rest.map((row, index) => (
                <ComparisonRow key={index} row={row} theme={theme} />
            ))}
        </>
    );
};
