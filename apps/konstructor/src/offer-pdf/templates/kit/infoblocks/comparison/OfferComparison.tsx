import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import { baseStyles } from '../../base.styles';
import { HEADING_PRESENCE } from '../../document/section.layout';
import { onSurface } from '../../document/surface.styles';
import { SurfaceGate } from '../../document/SurfaceGate';
import type { OfferPdfTheme } from '../../theme/offer-pdf-theme';
import { SplitGate } from '../SplitGate';
import { COMPARISON_LEGEND, COMPARISON_TITLE } from './comparison.util';
import { ComparisonTable } from './ComparisonTable';

export interface OfferComparisonProps {
    comparison: IComparisonRenderData;
    theme: OfferPdfTheme;
}

/**
 * Раздел «Сравнение комплектов»: два наполнения рядом, только названия
 * блоков. Идёт перед описанием наполнения и вместе с ним открывает новый лист.
 */
export const OfferComparison: FC<OfferComparisonProps> = ({
    comparison,
    theme,
}) => {
    const base = baseStyles(theme);
    return (
        <>
            <SurfaceGate theme={theme} />
            <View style={onSurface(theme, base.section)}>
                {/* заголовок не остаётся последним на листе: метка даёт ему соседа слева, без него minPresenceAhead первого элемента не работает */}
                <SplitGate presence={HEADING_PRESENCE} />
                <Text
                    style={base.h2}
                    wrap={false}
                    minPresenceAhead={HEADING_PRESENCE}
                >
                    {COMPARISON_TITLE}
                </Text>
                <Text style={base.caption}>{COMPARISON_LEGEND}</Text>
                <ComparisonTable comparison={comparison} theme={theme} />
            </View>
        </>
    );
};
