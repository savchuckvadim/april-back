import type { FC, ReactNode } from 'react';
import {
    Circle,
    Defs,
    LinearGradient,
    Path,
    Rect,
    Stop,
    Svg,
} from '@react-pdf/renderer';
import { A4 } from '../../kit/theme/offer-pdf-theme';
import { FRAME_COLOR, FRAME_LINE, RAIL } from '../lib/digit-frame.util';

/** Черты у верхнего и нижнего края листа */
const BAR = 3;

export interface DigitFrameProps {
    /** Правый нижний угол: уголок принта на титульнике, дорожка подвала на листе */
    children: ReactNode;
}

/**
 * Рамка листа из принта клиента: цветные черты сверху и снизу, линия с точкой в
 * левом поле, уголок. Стоит в полях, под текст не заходит.
 */
export const DigitFrame: FC<DigitFrameProps> = ({ children }) => (
    <Svg
        width={A4.width}
        height={A4.height}
        viewBox={`0 0 ${A4.width} ${A4.height}`}
    >
        <Defs>
            <LinearGradient id="digit-top" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor="#0755FF" />
                <Stop offset="50%" stopColor="#464AED" />
                <Stop offset="100%" stopColor="#25C9DF" />
            </LinearGradient>
            <LinearGradient id="digit-bottom" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor="#3877FF" />
                <Stop offset="50%" stopColor="#6B6DF0" />
                <Stop offset="100%" stopColor="#50D4E4" />
            </LinearGradient>
            <LinearGradient id="digit-rail" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#6A96FF" />
                <Stop offset="28%" stopColor="#C6E1FA" />
                <Stop offset="70%" stopColor="#EBF5FC" />
                <Stop offset="100%" stopColor="#739DFF" />
            </LinearGradient>
        </Defs>
        <Rect
            x={0}
            y={0}
            width={A4.width}
            height={BAR}
            fill="url(#digit-top)"
        />
        <Rect
            x={0}
            y={A4.height - BAR}
            width={A4.width}
            height={BAR}
            fill="url(#digit-bottom)"
        />
        <Rect
            x={RAIL.x}
            y={RAIL.top}
            width={RAIL.width}
            height={RAIL.bottom - RAIL.top}
            fill="url(#digit-rail)"
        />
        <Path
            d={`M${RAIL.x} ${RAIL.top} H50`}
            stroke={FRAME_COLOR}
            strokeWidth={FRAME_LINE}
            fill="none"
        />
        <Circle
            cx={RAIL.x + RAIL.width / 2}
            cy={RAIL.dot}
            r={5}
            fill="#FFFFFF"
            stroke="#C2D7F6"
            strokeWidth={0.8}
        />
        <Circle
            cx={RAIL.x + RAIL.width / 2}
            cy={RAIL.dot}
            r={2.1}
            fill="#2E7BEB"
        />
        {children}
    </Svg>
);
