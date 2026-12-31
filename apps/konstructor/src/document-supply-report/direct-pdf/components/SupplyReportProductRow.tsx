import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfProductRow } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportProductRowProps {
    row: SupplyReportPdfProductRow;
    theme: SupplyReportPdfTheme;
}

/** Строка таблицы товаров: название с видом размещения и деньги. */
export const SupplyReportProductRow: FC<SupplyReportProductRowProps> = ({
    row,
    theme,
}) => {
    const styles = supplyReportStyles(theme);
    return (
        <View style={styles.tableRow} wrap={false}>
            <Text style={styles.colNumber}>{row.number}</Text>
            <View style={styles.colName}>
                <Text>{row.name}</Text>
                {row.supply ? (
                    <Text style={styles.supply}>{row.supply}</Text>
                ) : null}
            </View>
            <Text style={[styles.colPrice, styles.cellRight]}>
                {row.defaultPrice}
            </Text>
            <Text style={[styles.colPrice, styles.cellRight]}>{row.price}</Text>
            <Text style={[styles.colQuantity, styles.cellRight]}>
                {row.quantity}
            </Text>
            <Text style={styles.colMeasure}>{row.measure}</Text>
            <Text style={[styles.colSum, styles.cellRight]}>{row.sum}</Text>
        </View>
    );
};
