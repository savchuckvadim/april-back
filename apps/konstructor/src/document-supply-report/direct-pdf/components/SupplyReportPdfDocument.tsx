import type { FC } from 'react';
import { Document, Page, Text, View } from '@react-pdf/renderer';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportContacts } from './SupplyReportContacts';
import { SupplyReportContent } from './SupplyReportContent';
import { SupplyReportFieldsSection } from './SupplyReportFieldsSection';
import { SupplyReportProducts } from './SupplyReportProducts';
import { SupplyReportSection } from './SupplyReportSection';
import { supplyReportStyles } from './supply-report-pdf.styles';

export interface SupplyReportPdfDocumentProps {
    model: SupplyReportPdfModel;
    theme: SupplyReportPdfTheme;
}

/**
 * Отчёт о поставке («Отчёт о продаже») одним документом. Разделы и поля те же,
 * что у Word-шаблона: продажа и поставка, клиент, договор и счёт, комплект и
 * стоимость, наполнение, контакты, описание ситуации. Тема даёт цвета, кегли и
 * шрифт.
 */
export const SupplyReportPdfDocument: FC<SupplyReportPdfDocumentProps> = ({
    model,
    theme,
}) => {
    const styles = supplyReportStyles(theme);

    return (
        <Document
            title={model.title}
            author="April"
            creator="April Konstructor"
            producer="April Konstructor"
            language="ru"
        >
            <Page size="A4" style={styles.page}>
                <View style={styles.content}>
                    <Text style={styles.title}>{model.title}</Text>
                    {model.subtitle ? (
                        <Text style={styles.subtitle}>{model.subtitle}</Text>
                    ) : null}

                    <SupplyReportFieldsSection
                        section={model.sale}
                        theme={theme}
                    />
                    <SupplyReportFieldsSection
                        section={model.client}
                        theme={theme}
                    />
                    <SupplyReportFieldsSection
                        section={model.contract}
                        theme={theme}
                    />
                    <SupplyReportProducts
                        products={model.products}
                        theme={theme}
                    />
                    <SupplyReportContent
                        content={model.content}
                        theme={theme}
                    />
                    <SupplyReportContacts
                        contacts={model.contacts}
                        theme={theme}
                    />
                    {model.notes.text ? (
                        <SupplyReportSection
                            title={model.notes.title}
                            theme={theme}
                        >
                            <Text>{model.notes.text}</Text>
                        </SupplyReportSection>
                    ) : null}
                </View>
                {/* номер страницы вне обёртки с lineHeight: иначе react-pdf не печатает динамический текст */}
                <Text
                    fixed
                    style={styles.pageNumber}
                    render={({ pageNumber, totalPages }) =>
                        `Стр. ${pageNumber} из ${totalPages}`
                    }
                />
            </Page>
        </Document>
    );
};
