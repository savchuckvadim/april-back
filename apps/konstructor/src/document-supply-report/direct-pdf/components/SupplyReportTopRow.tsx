import type { FC } from 'react';
import { View } from '@react-pdf/renderer';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportFieldsSection } from './SupplyReportFieldsSection';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportTopRowProps {
    sale: SupplyReportPdfModel['sale'];
    client: SupplyReportPdfModel['client'];
    contract: SupplyReportPdfModel['contract'];
    theme: SupplyReportPdfTheme;
}

/**
 * Верхний ряд отчёта: слева «Продажа и поставка» и под ней «Клиент», справа
 * «Договор и счёт». Каждая колонка делится между листами сама, по строкам, и
 * на следующем листе остаётся на своей стороне.
 */
export const SupplyReportTopRow: FC<SupplyReportTopRowProps> = ({
    sale,
    client,
    contract,
    theme,
}) => {
    const styles = supplyReportStyles(theme);

    return (
        <View style={styles.topRow}>
            <View style={styles.topColumn}>
                <SupplyReportFieldsSection section={sale} theme={theme} />
                <SupplyReportFieldsSection section={client} theme={theme} />
            </View>
            <View style={[styles.topColumn, styles.topColumnRight]}>
                <SupplyReportFieldsSection section={contract} theme={theme} />
            </View>
        </View>
    );
};
