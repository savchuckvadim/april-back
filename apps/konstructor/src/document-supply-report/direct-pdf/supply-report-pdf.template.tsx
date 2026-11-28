import type { ReactElement } from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import { SupplyReportPdfDocument } from './components/SupplyReportPdfDocument';
import type { SupplyReportPdfModel } from './model/supply-report-pdf.model';
import { findSupplyReportPdfStyle } from './style/supply-report-pdf-style.registry';

/**
 * Шаблон отчёта о поставке: модель → React-дерево `<Document>` для
 * @react-pdf/renderer. Тема берётся по коду стиля из модели; неизвестный код
 * даёт стиль по умолчанию. Данные шаблон не считает: всё приходит в модели.
 */
export const renderSupplyReportPdf = (
    model: SupplyReportPdfModel,
): ReactElement<DocumentProps> => (
    <SupplyReportPdfDocument
        model={model}
        theme={findSupplyReportPdfStyle(model.styleCode).theme}
    />
);
