import { Children, type FC, type ReactNode } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportSectionProps {
    title: string;
    theme: SupplyReportPdfTheme;
    children?: ReactNode;
}

/**
 * Раздел отчёта: короткий заголовок с тонкой линией и содержимое. Заголовок
 * идёт вместе с первым блоком содержимого: одним внизу листа он не остаётся.
 */
export const SupplyReportSection: FC<SupplyReportSectionProps> = ({
    title,
    theme,
    children,
}) => {
    const styles = supplyReportStyles(theme);
    const [first, ...rest] = Children.toArray(children);

    return (
        <View>
            <View wrap={false}>
                <Text style={styles.heading}>{title}</Text>
                {first}
            </View>
            {rest}
        </View>
    );
};
