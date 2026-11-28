import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportFieldRow } from './SupplyReportFieldRow';
import { SupplyReportSection } from './SupplyReportSection';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportContentProps {
    content: SupplyReportPdfModel['content'];
    theme: SupplyReportPdfTheme;
}

/** Две колонки текста. */
const Columns: FC<{
    left: string;
    right: string;
    theme: SupplyReportPdfTheme;
}> = ({ left, right, theme }) => {
    const styles = supplyReportStyles(theme);
    return (
        <View style={styles.columns}>
            <Text style={styles.column}>{left}</Text>
            <Text style={styles.column}>{right}</Text>
        </View>
    );
};

/**
 * «Наполнение»: уровень правовой поддержки, информационные блоки и LT-сервисы.
 * Блока LT-сервисов нет, когда обе колонки пусты.
 */
export const SupplyReportContent: FC<SupplyReportContentProps> = ({
    content,
    theme,
}) => {
    const styles = supplyReportStyles(theme);
    const { fields, legalTech } = content;
    const hasLegalTech = Boolean(legalTech.left || legalTech.right);

    return (
        <SupplyReportSection title={content.title} theme={theme}>
            <SupplyReportFieldRow field={content.legalSupport} theme={theme} />
            <Columns left={fields.left} right={fields.right} theme={theme} />
            {hasLegalTech ? (
                <View wrap={false}>
                    <Text style={styles.subHeading}>LT-сервисы</Text>
                    <Columns
                        left={legalTech.left}
                        right={legalTech.right}
                        theme={theme}
                    />
                </View>
            ) : null}
        </SupplyReportSection>
    );
};
