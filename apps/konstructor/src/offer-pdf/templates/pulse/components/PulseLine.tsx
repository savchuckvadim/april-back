import type { FC } from 'react';
import {
    Defs,
    LinearGradient,
    Path,
    Rect,
    Stop,
    Svg,
} from '@react-pdf/renderer';
import { A4, type OfferPdfTheme } from '../../kit/theme/offer-pdf-theme';
import { PULSE_BOX, PULSE_LINE, PULSE_PATH } from '../lib/pulse-line.util';

/** Цвет всплеска: в него же переходит градиент ровной линии */
const BEAT_COLOR = '#F0743C';

/** Линия импульса вместо черты подвала: ровная, у номера страницы — всплеск */
export const PulseLine: FC<{ theme: OfferPdfTheme }> = ({ theme }) => (
    <Svg
        width={A4.width}
        height={PULSE_BOX.height}
        viewBox={`0 ${PULSE_BOX.top} ${A4.width} ${PULSE_BOX.height}`}
    >
        <Defs>
            <LinearGradient id="pulse-line" x1="0" y1="0" x2="1" y2="0">
                <Stop
                    offset="0%"
                    stopColor={theme.colors.gradient?.[0] ?? BEAT_COLOR}
                />
                <Stop offset="100%" stopColor={BEAT_COLOR} />
            </LinearGradient>
        </Defs>
        <Rect
            x={PULSE_LINE.left}
            y={PULSE_LINE.y - PULSE_LINE.width / 2}
            width={PULSE_LINE.beat - PULSE_LINE.left}
            height={PULSE_LINE.width}
            fill="url(#pulse-line)"
        />
        <Path
            d={PULSE_PATH}
            stroke={BEAT_COLOR}
            strokeWidth={PULSE_LINE.width}
            strokeLinejoin="round"
            fill="none"
        />
    </Svg>
);
