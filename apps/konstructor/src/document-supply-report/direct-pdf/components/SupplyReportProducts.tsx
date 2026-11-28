import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportSection } from './SupplyReportSection';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportProductsProps {
    products: SupplyReportPdfModel['products'];
    theme: SupplyReportPdfTheme;
}

/**
 * Таблица товаров с итогами. Строки не рвутся, шапка идёт вместе с первой
 * строкой, итоги стоят одним блоком справа.
 */
export const SupplyReportProducts: FC<SupplyReportProductsProps> = ({
    products,
    theme,
}) => {
    const styles = supplyReportStyles(theme);

    const head = (
        <View style={styles.tableHead} wrap={false}>
            <Text style={[styles.headText, styles.colNumber]}>№</Text>
            <Text style={[styles.headText, styles.colName]}>Товар</Text>
            <Text style={[styles.headText, styles.colPrice, styles.cellRight]}>
                Прайс
            </Text>
            <Text style={[styles.headText, styles.colPrice, styles.cellRight]}>
                Цена
            </Text>
            <Text
                style={[styles.headText, styles.colQuantity, styles.cellRight]}
            >
                Кол.
            </Text>
            <Text style={[styles.headText, styles.colMeasure]}>Ед.</Text>
            <Text style={[styles.headText, styles.colSum, styles.cellRight]}>
                Стоимость
            </Text>
        </View>
    );

    const rows = products.rows.map((row, index) => (
        <View key={index} style={styles.tableRow} wrap={false}>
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
    ));

    const totals = (
        <View style={styles.totals} wrap={false}>
            {products.totals.map(total => (
                <View key={total.label} style={styles.totalRow}>
                    <Text
                        style={[
                            styles.totalLabel,
                            total.strong ? styles.strong : {},
                        ]}
                    >
                        {total.label}
                    </Text>
                    <Text
                        style={[
                            styles.totalValue,
                            total.strong ? styles.strong : {},
                        ]}
                    >
                        {total.value}
                    </Text>
                </View>
            ))}
        </View>
    );

    const [firstRow, ...otherRows] = rows;
    const lastRow = otherRows.pop();

    return (
        <SupplyReportSection title={products.title} theme={theme}>
            {/* шапка идёт вместе с первой строкой: одна внизу листа она не остаётся */}
            <View wrap={false}>
                {head}
                {firstRow}
                {lastRow ? null : totals}
            </View>
            {otherRows}
            {/* итоги идут вместе с последней строкой: оторванными от таблицы они не остаются */}
            {lastRow ? (
                <View wrap={false}>
                    {lastRow}
                    {totals}
                </View>
            ) : null}
        </SupplyReportSection>
    );
};
