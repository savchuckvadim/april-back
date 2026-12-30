import { OfferPdfTemplateCode } from '../../model/offer-pdf-template-code';
import { ManagerFooter } from '../kit/chrome/ManagerFooter';
import { defineOfferPdfTemplate } from '../kit/document/define-offer-pdf-template';
import { GarantPromo } from '../kit/promo/GarantPromo';
import { PulseCover } from './components/PulseCover';
import { PulseHeader } from './components/PulseHeader';
import { PulseUnderlay } from './components/PulseUnderlay';
import { PULSE_ASSETS, PULSE_THEME } from './pulse.theme';

/** «Импульс» — тёмный технологичный титульник, светлые листы с тёмной шапкой. */
export const pulseTemplate = defineOfferPdfTemplate({
    code: OfferPdfTemplateCode.PULSE,
    name: 'Импульс',
    description:
        'Тёмный технологичный стиль, как сайт Искры: на титульнике рука касается светового вихря, на белых листах тёмная шапка-капсула и линия импульса в подвале.',
    theme: PULSE_THEME,
    chrome: {
        Header: PulseHeader,
        Footer: ManagerFooter,
        Cover: PulseCover,
        Underlay: PulseUnderlay,
        Promo: GarantPromo,
    },
    assets: PULSE_ASSETS,
    logos: ['garant'],
});
