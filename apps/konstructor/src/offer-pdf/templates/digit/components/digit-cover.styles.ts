import {
    brandCoverStyles,
    COVER_MARGIN,
} from '../../kit/cover/brand-cover.styles';
import { A4 } from '../../kit/theme/offer-pdf-theme';

/** Плашка титульника во всю ширину набора, пропорции принта */
export const COVER_PLAQUE = {
    width: A4.width - COVER_MARGIN * 2,
    height: 118,
} as const;

/** Сторона свечения под дорожками */
export const COVER_GLOW = 142;

/** Расстановка титульника «Цифры» */
export const digitCoverStyles = brandCoverStyles((base, { fonts, sizes }) => ({
    main: { ...base.main, top: 330, width: 440 },
    // выше дорожек в правом нижнем углу
    bottom: { ...base.bottom, bottom: 134 },
    sheet: { position: 'absolute', top: 0, left: 0 },
    glow: { position: 'absolute', left: 448, bottom: -12 },
    circuit: { position: 'absolute', right: 13, bottom: 11 },
    plaque: { position: 'absolute', top: 150, left: COVER_MARGIN },
    plaqueTitle: {
        fontFamily: fonts.heading,
        fontSize: 27,
        fontWeight: 'bold',
        lineHeight: 1.18,
        color: '#FFFFFF',
    },
    plaqueNote: { marginTop: 5, fontSize: sizes.lg + 2, color: '#FFFFFF' },
}));
