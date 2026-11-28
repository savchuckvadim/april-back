import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfField } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportFieldRowProps {
    field: SupplyReportPdfField;
    theme: SupplyReportPdfTheme;
}

/**
 * Строка «подпись — значение». Значение выровнено по общей колонке; у строки
 * без подписи (подпись стоит внутри значения) колонка подписей остаётся пустой.
 */
export const SupplyReportFieldRow: FC<SupplyReportFieldRowProps> = ({
    field,
    theme,
}) => {
    const styles = supplyReportStyles(theme);

    return (
        <View style={styles.fieldRow} wrap={false}>
            {field.label === null ? null : (
                <Text style={styles.fieldLabel}>{field.label}</Text>
            )}
            <Text
                style={
                    field.label === null
                        ? styles.fieldValueBare
                        : styles.fieldValue
                }
            >
                {field.value}
            </Text>
        </View>
    );
};
