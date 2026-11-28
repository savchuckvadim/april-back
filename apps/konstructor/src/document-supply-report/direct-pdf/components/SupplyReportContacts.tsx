import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportSection } from './SupplyReportSection';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportContactsProps {
    contacts: SupplyReportPdfModel['contacts'];
    theme: SupplyReportPdfTheme;
}

/**
 * «Контакты»: контактное лицо и почта (подписи уже в значениях), затем
 * таблица контактов клиента. Раздела нет, когда нет ни строк, ни контактов.
 */
export const SupplyReportContacts: FC<SupplyReportContactsProps> = ({
    contacts,
    theme,
}) => {
    const styles = supplyReportStyles(theme);
    if (!contacts.lines.length && !contacts.rows.length) return null;

    const [firstRow, ...otherRows] = contacts.rows.map((row, index) => (
        <View key={index} style={styles.tableRow} wrap={false}>
            <View style={styles.contactName}>
                <Text>{row.name}</Text>
                {row.post ? (
                    <Text style={styles.supply}>{row.post}</Text>
                ) : null}
            </View>
            <Text style={styles.contactPhone}>{row.phone}</Text>
            <Text style={styles.contactStatus}>{row.status}</Text>
            <Text style={styles.contactComment}>{row.comment}</Text>
        </View>
    ));

    return (
        <SupplyReportSection title={contacts.title} theme={theme}>
            {contacts.lines.map((line, index) => (
                <Text key={index} style={styles.line} wrap={false}>
                    {line}
                </Text>
            ))}
            {firstRow ? (
                <View style={styles.contactsTable} wrap={false}>
                    <View style={styles.tableHead}>
                        <Text style={[styles.headText, styles.contactName]}>
                            ФИО, должность
                        </Text>
                        <Text style={[styles.headText, styles.contactPhone]}>
                            Телефон
                        </Text>
                        <Text style={[styles.headText, styles.contactStatus]}>
                            Лояльность
                        </Text>
                        <Text style={[styles.headText, styles.contactComment]}>
                            Комментарий
                        </Text>
                    </View>
                    {firstRow}
                </View>
            ) : null}
            {otherRows}
        </SupplyReportSection>
    );
};
