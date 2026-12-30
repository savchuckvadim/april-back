import { brandCoverStyles } from '../../kit/cover/brand-cover.styles';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import {
    coverPaperColor,
    coverTextColor,
} from '../../kit/theme/theme-colors.util';
import { PULSE_AMBER } from '../pulse.theme';

/**
 * Расстановка титульника «Импульса»: текст над световым вихрем (он начинается
 * с 40 % высоты листа), люди под ним.
 */
export const pulseCoverStyles = brandCoverStyles((base, theme) => {
    const text = coverTextColor(theme);
    return {
        // под картинкой: без файла белый текст остаётся на тёмном листе
        paper: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: A4.width,
            height: A4.height,
            backgroundColor: coverPaperColor(theme),
        },
        company: { ...base.company, color: text, opacity: 0.85 },
        main: { ...base.main, top: 138, width: 470 },
        kicker: { ...base.kicker, color: PULSE_AMBER },
        product: { ...base.product, color: text },
        supply: { ...base.supply, color: text, opacity: 0.88 },
        label: { ...base.label, color: PULSE_AMBER },
        value: { ...base.value, color: text },
        detail: { ...base.detail, color: text, opacity: 0.8 },
    };
});
