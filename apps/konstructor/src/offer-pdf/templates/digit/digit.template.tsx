import { OfferPdfTemplateCode } from '../../model/offer-pdf-template-code';
import { ManagerFooter } from '../kit/chrome/ManagerFooter';
import { defineOfferPdfTemplate } from '../kit/document/define-offer-pdf-template';
import { GarantPromo } from '../kit/promo/GarantPromo';
import { DigitCover } from './components/DigitCover';
import { DigitHeader } from './components/DigitHeader';
import { DigitUnderlay } from './components/DigitUnderlay';
import { DIGIT_THEME } from './digit.theme';

/** «Цифра» — светлый стиль с принтом вордовского КП клиента. */
export const digitTemplate = defineOfferPdfTemplate({
    code: OfferPdfTemplateCode.DIGIT,
    name: 'Цифра',
    description:
        'Светлый стиль на тему современных технологий: сине-фиолетовая плашка с созвездием, тонкая рамка листа и дорожки микросхемы в углу.',
    theme: DIGIT_THEME,
    chrome: {
        Header: DigitHeader,
        Footer: ManagerFooter,
        Cover: DigitCover,
        Underlay: DigitUnderlay,
        Promo: GarantPromo,
    },
    logos: ['garant'],
});
