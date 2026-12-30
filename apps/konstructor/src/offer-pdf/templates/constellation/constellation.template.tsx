import { OfferPdfTemplateCode } from '../../model/offer-pdf-template-code';
import { ManagerFooter } from '../kit/chrome/ManagerFooter';
import { defineOfferPdfTemplate } from '../kit/document/define-offer-pdf-template';
import { GarantPromo } from '../kit/promo/GarantPromo';
import { ConstellationCover } from './components/ConstellationCover';
import { ConstellationHeader } from './components/ConstellationHeader';
import { ConstellationUnderlay } from './components/ConstellationUnderlay';
import {
    CONSTELLATION_ASSETS,
    CONSTELLATION_THEME,
} from './constellation.theme';

/** «Созвездие» — светлый технологичный стиль: сеть узлов и круг прибора. */
export const constellationTemplate = defineOfferPdfTemplate({
    code: OfferPdfTemplateCode.CONSTELLATION,
    name: 'Созвездие',
    description:
        'Светлый технологичный стиль, как сайт Гарант LegalTech: на титульнике сеть узлов со значками сервисов вокруг круга прибора, на листах фрагмент сети в углу.',
    theme: CONSTELLATION_THEME,
    chrome: {
        Header: ConstellationHeader,
        Footer: ManagerFooter,
        Cover: ConstellationCover,
        Underlay: ConstellationUnderlay,
        Promo: GarantPromo,
    },
    assets: CONSTELLATION_ASSETS,
    logos: ['garant'],
});
