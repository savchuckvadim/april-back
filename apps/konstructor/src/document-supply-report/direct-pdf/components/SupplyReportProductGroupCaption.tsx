import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfProductGroup } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportProductGroupCaptionProps {
    group: SupplyReportPdfProductGroup;
    theme: SupplyReportPdfTheme;
}

/** Подзаголовок таблицы товаров: название варианта, его договор и стоимость. */
export const SupplyReportProductGroupCaption: FC<
    SupplyReportProductGroupCaptionProps
> = ({ group, theme }) => {
    const styles = supplyReportStyles(theme);
    return (
        <View style={styles.tableCaption}>
            <View style={styles.colName}>
                <Text style={styles.strong}>{group.title}</Text>
                {group.note ? (
                    <Text style={styles.supply}>{group.note}</Text>
                ) : null}
            </View>
            <Text style={[styles.colSum, styles.cellRight, styles.strong]}>
                {group.sum}
            </Text>
        </View>
    );
};
