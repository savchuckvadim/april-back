import type { FC } from 'react';
import type { SupplyReportPdfSection } from '../model/supply-report-pdf.model';
import type { SupplyReportPdfTheme } from '../style/supply-report-pdf-style.registry';
import { SupplyReportFieldRow } from './SupplyReportFieldRow';
import { SupplyReportSection } from './SupplyReportSection';

export interface SupplyReportFieldsSectionProps {
    section: SupplyReportPdfSection;
    theme: SupplyReportPdfTheme;
}

/** Раздел из строк «подпись — значение» в колонке верхнего ряда. */
export const SupplyReportFieldsSection: FC<SupplyReportFieldsSectionProps> = ({
    section,
    theme,
}) => (
    <SupplyReportSection title={section.title} theme={theme}>
        {section.fields.map((field, index) => (
            <SupplyReportFieldRow
                key={index}
                field={field}
                theme={theme}
                narrow
            />
        ))}
    </SupplyReportSection>
);
