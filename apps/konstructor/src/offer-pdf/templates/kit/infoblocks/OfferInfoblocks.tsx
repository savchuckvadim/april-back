import type { FC } from 'react';
import { OfferPdfDocumentModel } from '../../../model/offer-pdf-document.model';
import type { OfferPdfTheme } from '../theme/offer-pdf-theme';
import { OfferComparison, printedComparison } from './comparison';
import { InfoblocksSection } from './InfoblocksSection';

export interface OfferInfoblocksProps {
    model: OfferPdfDocumentModel;
    theme: OfferPdfTheme;
}

/**
 * Наполнение документа: таблица сравнения двух комплектов, если её прислали
 * (`ComplectsComparison`), и за ней само наполнение с описаниями.
 */
export const OfferInfoblocks: FC<OfferInfoblocksProps> = ({ model, theme }) => {
    const comparison = printedComparison(model.data);
    return (
        <>
            {comparison ? (
                <OfferComparison comparison={comparison} theme={theme} />
            ) : null}
            <InfoblocksSection model={model} theme={theme} />
        </>
    );
};
